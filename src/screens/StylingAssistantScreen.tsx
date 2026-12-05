import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/types';
import { stylingAssistantService, ChatMessage } from '../services/stylingAssistantService';
import { closetAPI, getCurrentUserId } from '../services/api';
import { outfitsService, styleProfileService } from '../services/firestore';
import { getCurrentWeather, CurrentWeather } from '../services/weatherService';
import { PersonalStyleProfile } from '../models/personalStyleProfile';
import { profileInviteDue, ProfileKnowledge } from '../services/profilePrompts';
import { Item } from '../types';
import Toast from '../components/Toast';
import { useToast } from '../hooks/useToast';
import { TourTarget, tourSignal } from '../tour/Tour';
import { useProfileRevisionReload } from '../hooks/useProfileRevisionReload';
import { colors, radius, fonts, type as textType } from '../theme/designSystem';

const ITEM_SIZE = 64;

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

const OCCASIONS = ['Casual', 'Work', 'Formal', 'Date', 'Workout', 'Party'];
const MOODS = ['Confident', 'Relaxed', 'Adventurous', 'Professional', 'Romantic', 'Energetic'];

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  type: 'text',
  content: "Hi! I'm your personal stylist — I know what's in your closet. Ask me anything, or tap \"Get My Outfit\" below for a full recommendation tailored to today's weather, your occasion, and your mood.",
  timestamp: new Date().toISOString(),
};

export default function StylingAssistantScreen() {
  const navigation = useNavigation<NavigationProp>();
  const scrollViewRef = useRef<ScrollView>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [closetItems, setClosetItems] = useState<Item[]>([]);
  const [quickSuggestions, setQuickSuggestions] = useState<string[]>([]);
  const [weather, setWeather] = useState<CurrentWeather | null>(null);
  const [styleProfile, setStyleProfile] = useState<PersonalStyleProfile | null>(null);
  // 'unknown' until the profile has actually been read, and again if the
  // read fails. The "build your style profile" invitation used to show in
  // both of those states - so every member saw it flash on opening the tab,
  // and it stayed for anyone whose read failed.
  const [profileState, setProfileState] = useState<ProfileKnowledge>('unknown');
  // Undefined until the closet has been read.
  const [closetCount, setClosetCount] = useState<number | undefined>(undefined);
  const [outfitPickerOpen, setOutfitPickerOpen] = useState(false);
  const [selectedOccasion, setSelectedOccasion] = useState<string | null>(null);
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [savedOutfitMessageIds, setSavedOutfitMessageIds] = useState<Set<string>>(new Set());
  const { toast, showToast, hideToast } = useToast();

  useEffect(() => {
    loadData();
    // Weather and style profile load independently and don't block the chat becoming usable
    getCurrentWeather().then(setWeather);
    styleProfileService
      .getStyleProfile(getCurrentUserId())
      .then(profile => {
        setStyleProfile(profile);
        setProfileState(profile ? 'has' : 'none');
      })
      .catch(() => setStyleProfile(null));
  }, []);

  // The chat tab stays mounted. A profile saved elsewhere is re-read on the
  // next focus so the stylist is briefed with the current archetypes, not
  // the ones from when the tab first opened. A failed re-read keeps the old one.
  useProfileRevisionReload(() => {
    styleProfileService
      .getStyleProfile(getCurrentUserId())
      .then(profile => {
        setStyleProfile(profile);
        setProfileState(profile ? 'has' : 'none');
      })
      .catch(() => undefined);
  });

  const loadData = async () => {
    try {
      setLoading(true);

      // Closet items and chat history load in parallel - independent reads
      const [response, history, suggestions] = await Promise.all([
        closetAPI.getItems(getCurrentUserId()),
        stylingAssistantService.getConversation(getCurrentUserId()),
        stylingAssistantService.getQuickSuggestions(),
      ]);

      const items: Item[] = response.data.map((item: any) => ({
        id: item.id,
        name: item.name || 'Item',
        imageUrl: item.imageUrl,
        category: item.category as any,
        color: item.color,
        brand: item.brand,
        price: item.price || 0,
        wornCount: item.wornCount,
        lastWornDate: item.lastWornDate,
        purchaseDate: item.purchaseDate,
        createdAt: item.createdAt,
        tags: item.tags,
        seasons: item.seasons,
        style: item.style,
      }));
      setClosetItems(items);
      setClosetCount(items.length);
      setQuickSuggestions(suggestions);

      if (history.length > 0) {
        const hydrated = history.map(msg =>
          msg.itemIds && msg.itemIds.length > 0 && !msg.items
            ? { ...msg, items: msg.itemIds.map(id => items.find(i => i.id === id)).filter((i): i is Item => Boolean(i)) }
            : msg
        );
        setMessages(hydrated);
      }
      // If there's no history, the local WELCOME_MESSAGE already shown stays - no AI
      // call needed just to say hello, so the screen is interactive instantly.
    } catch (error) {
      console.error('Error loading data:', error);
      showToast('Failed to load your closet', 'error');
    } finally {
      setLoading(false);
    }
  };

  const doSend = async (
    messageText: string,
    context?: { occasion?: string; mood?: string },
    historyOverride?: ChatMessage[],
    isRetry?: boolean
  ) => {
    if (!messageText || sending) return;

    const localHistory = historyOverride ?? messages;
    const optimisticUser: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: 'user',
      type: 'text',
      content: messageText,
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, optimisticUser]);
    setSending(true);

    try {
      // Weather and style profile are always sent as ambient context - the AI factors them
      // into every answer, not just explicit outfit requests.
      const { assistantMessage } = await stylingAssistantService.sendMessage(
        getCurrentUserId(),
        messageText,
        closetItems,
        localHistory,
        {
          occasion: context?.occasion,
          mood: context?.mood,
          weather: weather || undefined,
          styleProfile,
        },
        { skipSaveUserMessage: isRetry }
      );
      setMessages(prev => [...prev, assistantMessage]);
    } catch (error) {
      console.error('Error sending message:', error);
      showToast('Failed to send message', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleSendMessage = (text?: string) => {
    const messageText = text || inputText.trim();
    if (!messageText) return;
    setInputText('');
    // The first-run guide's "ask it something" step ends here (no-op otherwise).
    tourSignal('chat.asked');
    doSend(messageText);
  };

  const handleGetOutfit = () => {
    const parts = ['What should I wear'];
    if (selectedOccasion) parts.push(`for a ${selectedOccasion.toLowerCase()} occasion`);
    if (selectedMood) parts.push(`when I'm feeling ${selectedMood.toLowerCase()}`);
    const messageText = `${parts.join(' ')}?`;
    setOutfitPickerOpen(false);
    doSend(messageText, { occasion: selectedOccasion || undefined, mood: selectedMood || undefined });
  };

  // A failed reply is local-only: drop it and the question it answered, then
  // ask again with the same history the first attempt had.
  const handleRetry = (failedId: string) => {
    const idx = messages.findIndex(m => m.id === failedId);
    const question = [...messages.slice(0, idx)].reverse().find(m => m.role === 'user');
    if (!question) return;
    const trimmed = messages.filter(m => m.id !== failedId && m.id !== question.id);
    setMessages(trimmed);
    doSend(question.content, undefined, trimmed, true);
  };

  const confirmClearChat = () => {
    Alert.alert('Clear this chat?', 'Your whole conversation with the stylist will be deleted.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: handleClearChat },
    ]);
  };

  const handleClearChat = async () => {
    try {
      await stylingAssistantService.clearConversation(getCurrentUserId());
      setMessages([WELCOME_MESSAGE]);
      showToast('Chat cleared', 'success');
    } catch (error) {
      showToast('Failed to clear chat', 'error');
    }
  };

  const handleSaveOutfit = async (message: ChatMessage) => {
    if (!message.items || message.items.length === 0) return;
    try {
      await outfitsService.create(
        getCurrentUserId(),
        message.items.map(item => item.id),
        selectedOccasion || undefined,
        'AI Stylist pick'
      );
      setSavedOutfitMessageIds(prev => new Set(prev).add(message.id));
      showToast('Outfit saved!', 'success');
    } catch (error) {
      console.error('Error saving outfit:', error);
      showToast('Failed to save outfit', 'error');
    }
  };

  const formatTime = (timestamp: string): string => {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  };

  const renderMessage = (message: ChatMessage) => {
    const isUser = message.role === 'user';
    const isSaved = savedOutfitMessageIds.has(message.id);

    return (
      <View key={message.id} style={[styles.messageContainer, isUser && styles.userMessageContainer]}>
        <View style={[styles.messageBubble, isUser ? styles.userBubble : styles.assistantBubble]}>
          <Text style={[styles.messageText, isUser && styles.userMessageText, !isUser && styles.assistantMessageText]}>
            {message.content}
          </Text>

          {message.type === 'outfit' && message.items && message.items.length > 0 && (
            <>
              <View style={styles.outfitContainer}>
                {message.items.map((item, index) => (
                  <TouchableOpacity
                    key={index}
                    style={styles.outfitItem}
                    onPress={() =>
                      // Shop-composed looks hold product ids, not closet ids -
                      // ClosetItemDetail would open on nothing.
                      message.fromShop
                        ? navigation.navigate('ProductDetail', {
                            productId: item.id,
                            surface: 'chat',
                          })
                        : navigation.navigate('ClosetItemDetail', { closetItemId: item.id })
                    }
                  >
                    <Image source={{ uri: item.imageUrl }} style={styles.outfitItemImage} />
                    <Text style={styles.outfitItemName} numberOfLines={1}>
                      {item.category}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {message.fromShop ? (
                // Saving would write shop ids into Outfits; browsing is the
                // honest action for a look the user doesn't own yet.
                <TouchableOpacity
                  style={styles.saveOutfitButton}
                  onPress={() => navigation.navigate('Shop')}
                >
                  <Text style={styles.saveOutfitText}>Shop this look →</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[styles.saveOutfitButton, isSaved && styles.saveOutfitButtonSaved]}
                  onPress={() => handleSaveOutfit(message)}
                  disabled={isSaved}
                >
                  <Text style={[styles.saveOutfitText, isSaved && styles.saveOutfitTextSaved]}>
                    {isSaved ? '✓ Saved to Outfits' : '+ Save This Outfit'}
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}

          {message.failed && (
            <TouchableOpacity
              style={styles.saveOutfitButton}
              onPress={() => handleRetry(message.id)}
              disabled={sending}
            >
              <Text style={styles.saveOutfitText}>Try again</Text>
            </TouchableOpacity>
          )}

          <Text style={[styles.messageTime, isUser && styles.userMessageTime]}>
            {formatTime(message.timestamp)}
          </Text>
        </View>
      </View>
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.ink} />
          <Text style={styles.loadingText}>Loading your closet...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerAvatar}>
            <Text style={styles.headerAvatarText}>S</Text>
          </View>
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>Your stylist</Text>
            {/* No "ONLINE" - it read as a presence status the app can't vouch for. */}
            {weather ? (
              <Text style={styles.headerSubtitle}>
                AI STYLIST · {weather.temperature}° · WARM &amp; DIRECT
              </Text>
            ) : (
              <Text style={styles.headerSubtitle}>AI STYLIST · WARM &amp; DIRECT</Text>
            )}
          </View>
          <TouchableOpacity onPress={confirmClearChat}>
            <Text style={styles.clearButton}>CLEAR</Text>
          </TouchableOpacity>
        </View>

        {/* Personalization context strip */}
        {styleProfile ? (
          <View style={styles.contextStrip}>
            <Text style={styles.contextStripText} numberOfLines={1}>
              Personalizing with your style profile
              {styleProfile.styleArchetypes.length > 0 ? `: ${styleProfile.styleArchetypes.slice(0, 2).join(', ')}` : ''}
              {weather ? ' + live weather + time of day' : ' + time of day'}
            </Text>
          </View>
        ) : profileInviteDue(profileState, closetCount) ? (
          // Only a confirmed-new account: no profile on the server and no
          // clothes in the closet. Never while loading, never after a failed
          // read, never a member who has already built a closet.
          <TouchableOpacity
            style={styles.contextStripPrompt}
            onPress={() => navigation.navigate('StyleProfileBuilder')}
          >
            <Text style={styles.contextStripPromptText}>
              Build your style profile for sharper picks →
            </Text>
          </TouchableOpacity>
        ) : null}

        {/* Get My Outfit */}
        <View style={styles.outfitCard}>
          <TouchableOpacity
            style={styles.outfitCardHeader}
            onPress={() => setOutfitPickerOpen(prev => !prev)}
          >
            <Text style={styles.outfitCardTitle}>GET MY OUTFIT</Text>
            <Ionicons
              name={outfitPickerOpen ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={colors.inkMuted}
            />
          </TouchableOpacity>

          {outfitPickerOpen && (
            <View style={styles.outfitCardBody}>
              <Text style={styles.pickerLabel}>Occasion</Text>
              <View style={styles.chipRow}>
                {OCCASIONS.map(occ => (
                  <TouchableOpacity
                    key={occ}
                    style={[styles.pickerChip, selectedOccasion === occ && styles.pickerChipActive]}
                    onPress={() => setSelectedOccasion(prev => (prev === occ ? null : occ))}
                  >
                    <Text style={[styles.pickerChipText, selectedOccasion === occ && styles.pickerChipTextActive]}>
                      {occ}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.pickerLabel}>Mood</Text>
              <View style={styles.chipRow}>
                {MOODS.map(mood => (
                  <TouchableOpacity
                    key={mood}
                    style={[styles.pickerChip, selectedMood === mood && styles.pickerChipActive]}
                    onPress={() => setSelectedMood(prev => (prev === mood ? null : mood))}
                  >
                    <Text style={[styles.pickerChipText, selectedMood === mood && styles.pickerChipTextActive]}>
                      {mood}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity style={styles.getOutfitButton} onPress={handleGetOutfit} disabled={sending}>
                <Text style={styles.getOutfitButtonText}>
                  Get Recommendation {weather ? `(${weather.temperature}° · ${weather.condition})` : ''}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Messages */}
        <ScrollView
          ref={scrollViewRef}
          style={styles.messagesContainer}
          contentContainerStyle={styles.messagesContent}
          onContentSizeChange={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
        >
          {messages.map(renderMessage)}

          {sending && (
            <View style={styles.typingIndicator}>
              <View style={styles.typingBubble}>
                <View style={styles.typingDots}>
                  <View style={styles.typingDot} />
                  <View style={styles.typingDot} />
                  <View style={styles.typingDot} />
                </View>
              </View>
            </View>
          )}
        </ScrollView>

        {/* One block the first-run guide can put a ring around - the ready-made
            questions and the box to type one in. It adds no spacing. */}
        <TourTarget id="chat.ask">
        {/* Quick Suggestions */}
        {messages.length <= 1 && quickSuggestions.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.suggestionsScroll}
            contentContainerStyle={styles.suggestionsContainer}
          >
            {quickSuggestions.map((suggestion, index) => (
              <TouchableOpacity
                key={index}
                style={styles.suggestionChip}
                onPress={() => handleSendMessage(suggestion)}
              >
                <Text style={styles.suggestionText}>{suggestion}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* Input */}
        <View style={styles.inputContainer}>
          <TextInput
            style={styles.input}
            placeholder="Ask me anything about fashion..."
            placeholderTextColor={colors.inkFaint}
            value={inputText}
            onChangeText={setInputText}
            onSubmitEditing={() => handleSendMessage()}
            multiline
            maxLength={500}
          />
          <TouchableOpacity
            style={[styles.sendButton, (!inputText.trim() || sending) && styles.sendButtonDisabled]}
            onPress={() => handleSendMessage()}
            disabled={!inputText.trim() || sending}
          >
            <Text style={styles.sendButtonText}>Send</Text>
          </TouchableOpacity>
        </View>
        </TourTarget>
      </KeyboardAvoidingView>

      <Toast
        visible={toast.visible}
        message={toast.message}
        type={toast.type}
        onHide={hideToast}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bone,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.inkMuted,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 20,
    paddingBottom: 16,
    backgroundColor: colors.bone,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  headerAvatar: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: colors.sand,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  headerAvatarText: {
    fontFamily: fonts.serifItalic,
    fontSize: 18,
    color: colors.tobacco,
  },
  headerCenter: {
    flex: 1,
  },
  headerTitle: {
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.ink,
  },
  headerSubtitle: {
    fontFamily: fonts.sans,
    fontSize: 10,
    letterSpacing: 1,
    color: colors.tobacco,
    marginTop: 2,
  },
  clearButton: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: colors.inkMuted,
  },
  contextStrip: {
    borderRadius: radius.md,
    backgroundColor: colors.paper,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  contextStripText: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.tobacco,
  },
  contextStripPrompt: {
    borderRadius: radius.md,
    backgroundColor: colors.paper,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  contextStripPromptText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 11,
    color: colors.ink,
  },
  outfitCard: {
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.hair,
  },
  outfitCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  outfitCardTitle: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 11,
    letterSpacing: 1.4,
    color: colors.ink,
  },
  outfitCardBody: {
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  pickerLabel: {
    ...textType.eyebrow,
    marginBottom: 8,
    marginTop: 8,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pickerChip: {
    borderRadius: radius.full,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.hair,
  },
  pickerChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  pickerChipText: {
    fontFamily: fonts.sansMedium,
    fontSize: 11,
    letterSpacing: 0.6,
    color: colors.ink,
  },
  pickerChipTextActive: {
    color: colors.bone,
  },
  getOutfitButton: {
    borderRadius: radius.full,
    marginTop: 16,
    backgroundColor: colors.rust,
    paddingVertical: 14,
    alignItems: 'center',
  },
  getOutfitButtonText: {
    fontFamily: fonts.sansSemiBold,
    color: colors.bone,
    fontSize: 11,
    letterSpacing: 1.4,
  },
  messagesContainer: {
    flex: 1,
  },
  messagesContent: {
    padding: 20,
    paddingBottom: 28,
  },
  messageContainer: {
    marginBottom: 12,
    alignItems: 'flex-start',
  },
  userMessageContainer: {
    alignItems: 'flex-end',
  },
  messageBubble: {
    borderRadius: radius.md,
    maxWidth: '82%',
    padding: 14,
  },
  assistantBubble: {
    backgroundColor: colors.paper,
  },
  userBubble: {
    backgroundColor: colors.ink,
  },
  messageText: {
    fontFamily: fonts.sans,
    fontSize: 15,
    color: colors.ink,
    lineHeight: 21,
  },
  assistantMessageText: {
    fontFamily: fonts.sans,
  },
  userMessageText: {
    fontFamily: fonts.sans,
    color: colors.bone,
  },
  messageTime: {
    fontFamily: fonts.sans,
    fontSize: 10,
    color: colors.inkFaint,
    marginTop: 6,
  },
  userMessageTime: {
    color: colors.bone,
    opacity: 0.6,
  },
  outfitContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.hair,
  },
  outfitItem: {
    // No horizontal scroll needed - items wrap onto additional rows instead,
    // so the whole outfit is always visible without any nested scroll view.
  },
  outfitItemImage: {
    borderRadius: radius.sm,
    width: ITEM_SIZE,
    height: ITEM_SIZE,
    backgroundColor: colors.sand,
    marginBottom: 3,
  },
  outfitItemName: {
    fontFamily: fonts.sans,
    fontSize: 9,
    lineHeight: 12,
    color: colors.inkMuted,
    textAlign: 'center',
    width: ITEM_SIZE,
  },
  saveOutfitButton: {
    borderRadius: radius.full,
    marginTop: 8,
    paddingVertical: 10,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.hair,
    alignItems: 'center',
  },
  saveOutfitButtonSaved: {
    backgroundColor: colors.sand,
    borderColor: colors.sand,
  },
  saveOutfitText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 10,
    letterSpacing: 1,
    color: colors.ink,
  },
  saveOutfitTextSaved: {
    color: colors.tobacco,
  },
  typingIndicator: {
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  typingBubble: {
    borderRadius: radius.md,
    backgroundColor: colors.paper,
    padding: 16,
  },
  typingDots: {
    flexDirection: 'row',
    gap: 6,
  },
  typingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.tobacco,
  },
  suggestionsScroll: {
    maxHeight: 68,
    borderTopWidth: 1,
    borderTopColor: colors.hair,
    backgroundColor: colors.bone,
  },
  suggestionsContainer: {
    paddingHorizontal: 12,
    paddingVertical: 14,
    gap: 8,
    alignItems: 'center',
  },
  suggestionChip: {
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.hair,
  },
  suggestionText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    color: colors.ink,
  },
  inputContainer: {
    flexDirection: 'row',
    padding: 12,
    backgroundColor: colors.bone,
    borderTopWidth: 1,
    borderTopColor: colors.hair,
    gap: 8,
  },
  input: {
    borderRadius: radius.md,
    flex: 1,
    backgroundColor: colors.paper,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontFamily: fonts.sans,
    fontSize: 15,
    color: colors.ink,
    maxHeight: 100,
  },
  sendButton: {
    borderRadius: radius.full,
    backgroundColor: colors.rust,
    paddingHorizontal: 20,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  // Disabled stays rust at reduced opacity - never a grey fill.
  sendButtonDisabled: {
    opacity: 0.4,
  },
  sendButtonText: {
    fontFamily: fonts.sansSemiBold,
    color: colors.bone,
    fontSize: 12,
    letterSpacing: 1,
  },
});
