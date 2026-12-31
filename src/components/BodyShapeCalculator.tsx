/**
 * The body shape calculator on the public guide page
 * (GuideBodyShapeCalculatorScreen in screens/GuideScreens.tsx).
 *
 * Four tape measurements in, the nearest shape out. All of it happens in
 * this component's state: nothing is saved, logged or sent, which is what
 * the page tells the reader. The rules live in utils/bodyShape.ts.
 */

import React from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import SiteLink from './SiteLink';
import { colors, fonts, type as textType, spacing, radius } from '../theme/designSystem';
import {
  BODY_SHAPES,
  BodyShapeResult,
  FieldErrors,
  MEASUREMENT_FIELDS,
  MeasurementField,
  MeasurementUnit,
  classifyBodyShape,
  parseMeasurement,
  validateMeasurements,
} from '../utils/bodyShape';

const FIELDS: Record<MeasurementField, { label: string; how: string }> = {
  shoulders: {
    label: 'Shoulders',
    how: 'Around the widest part of your shoulders, over the tops of your arms, tape level.',
  },
  bust: {
    label: 'Bust or chest',
    how: 'Around the fullest part, tape level across the back, in whatever you normally wear underneath.',
  },
  waist: {
    label: 'Waist',
    how: 'Around the narrowest part of your torso, usually just above the navel. Breathe out normally first.',
  },
  hips: {
    label: 'Hips',
    how: 'Around the fullest part of your hips and seat, feet together.',
  },
};

const UNITS: { unit: MeasurementUnit; label: string; spoken: string }[] = [
  { unit: 'in', label: 'Inches', spoken: 'inches' },
  { unit: 'cm', label: 'Centimetres', spoken: 'centimetres' },
];

const EMPTY: Record<MeasurementField, string> = { shoulders: '', bust: '', waist: '', hips: '' };

export default function BodyShapeCalculator() {
  const [unit, setUnit] = React.useState<MeasurementUnit>('in');
  const [text, setText] = React.useState(EMPTY);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [result, setResult] = React.useState<BodyShapeResult | null>(null);
  const [focused, setFocused] = React.useState<MeasurementField | null>(null);
  const inputs = React.useRef<Partial<Record<MeasurementField, TextInput | null>>>({});

  const spoken = UNITS.find(u => u.unit === unit)!.spoken;

  const change = (field: MeasurementField, value: string) => {
    setText(current => ({ ...current, [field]: value }));
    if (errors[field]) setErrors(({ [field]: _gone, ...rest }) => rest);
    setResult(null);
  };

  const switchUnit = (next: MeasurementUnit) => {
    if (next === unit) return;
    setUnit(next);
    setErrors({});
    setResult(null);
  };

  const calculate = () => {
    const values = {
      shoulders: parseMeasurement(text.shoulders),
      bust: parseMeasurement(text.bust),
      waist: parseMeasurement(text.waist),
      hips: parseMeasurement(text.hips),
    };
    const found = validateMeasurements(values, unit);
    setErrors(found);
    setResult(Object.keys(found).length ? null : classifyBodyShape(values, unit));
  };

  const reset = () => {
    setText(EMPTY);
    setErrors({});
    setResult(null);
  };

  const info = result ? BODY_SHAPES[result.shape] : null;

  return (
    <View style={styles.card}>
      <Text style={styles.cardLabel}>YOUR MEASUREMENTS</Text>

      <View style={styles.unitRow} accessibilityRole="radiogroup" accessibilityLabel="Unit of measurement">
        {UNITS.map(option => {
          const selected = option.unit === unit;
          return (
            <TouchableOpacity
              key={option.unit}
              style={[styles.unit, selected && styles.unitSelected]}
              onPress={() => switchUnit(option.unit)}
              accessibilityRole="radio"
              accessibilityState={{ selected, checked: selected }}
              accessibilityLabel={`Measure in ${option.spoken}`}
              activeOpacity={0.8}
            >
              <Text style={[styles.unitText, selected && styles.unitTextSelected]}>{option.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {MEASUREMENT_FIELDS.map((field, index) => {
        const next = MEASUREMENT_FIELDS[index + 1];
        const error = errors[field];
        return (
          <View key={field} style={styles.field}>
            <Text style={styles.fieldLabel}>
              {FIELDS[field].label} <Text style={styles.fieldUnit}>({unit})</Text>
            </Text>
            <TextInput
              ref={node => {
                inputs.current[field] = node;
              }}
              style={[styles.input, focused === field && styles.inputFocused, !!error && styles.inputError]}
              value={text[field]}
              onChangeText={value => change(field, value)}
              onFocus={() => setFocused(field)}
              onBlur={() => setFocused(null)}
              keyboardType="decimal-pad"
              inputMode="decimal"
              maxLength={6}
              autoCorrect={false}
              placeholder={unit === 'in' ? 'e.g. 38' : 'e.g. 96'}
              placeholderTextColor={colors.inkFaint}
              accessibilityLabel={`${FIELDS[field].label} in ${spoken}`}
              accessibilityHint={FIELDS[field].how}
              returnKeyType={next ? 'next' : 'done'}
              submitBehavior={next ? 'submit' : 'blurAndSubmit'}
              onSubmitEditing={() => (next ? inputs.current[next]?.focus() : calculate())}
            />
            <Text style={styles.how}>{FIELDS[field].how}</Text>
            {!!error && (
              <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
                {FIELDS[field].label}: {error}
              </Text>
            )}
          </View>
        );
      })}

      <TouchableOpacity
        style={styles.button}
        onPress={calculate}
        accessibilityRole="button"
        accessibilityLabel="Find my shape"
        activeOpacity={0.85}
      >
        <Text style={styles.buttonText}>Find my shape</Text>
      </TouchableOpacity>
      <Text style={styles.privacy}>
        Worked out on your device. Your measurements are not saved or sent anywhere.
      </Text>

      {result && info && (
        <View style={styles.result} accessibilityLiveRegion="polite">
          <Text style={styles.cardLabel}>NEAREST SHAPE</Text>
          <Text style={styles.resultTitle}>{info.label}</Text>
          <Text style={styles.resultSummary}>{info.summary}</Text>

          <Text style={styles.resultHeading}>What decided it</Text>
          {result.reasons.map(reason => (
            <View key={reason} style={styles.li}>
              <Text style={styles.liDot}>·</Text>
              <Text style={styles.liText}>{reason}</Text>
            </View>
          ))}

          <Text style={styles.resultHeading}>Things to try</Text>
          {info.suggestions.map(suggestion => (
            <View key={suggestion} style={styles.li}>
              <Text style={styles.liDot}>·</Text>
              <Text style={styles.liText}>{suggestion}</Text>
            </View>
          ))}

          <Text style={styles.resultNote}>
            A near neighbour, not a verdict. If two shapes sound like you, borrow from both.{' '}
            <SiteLink screen="GuideBodyTypes" style={styles.link}>
              Read the full body type guide
            </SiteLink>
          </Text>
          <TouchableOpacity onPress={reset} accessibilityRole="button" accessibilityLabel="Clear measurements" style={styles.reset}>
            <Text style={styles.resetText}>Clear measurements</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: spacing.xs,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.paper,
    borderWidth: 1,
    borderColor: colors.hair,
    padding: spacing.lg,
  },
  cardLabel: { ...textType.eyebrow, marginBottom: spacing.sm },
  unitRow: { flexDirection: 'row', gap: spacing.xs, marginBottom: spacing.md },
  unit: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 11,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.hair,
    backgroundColor: colors.card,
  },
  unitSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  unitText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.ink },
  unitTextSelected: { color: colors.white },

  field: { marginBottom: spacing.md },
  fieldLabel: { fontFamily: fonts.sansSemiBold, fontSize: 14, color: colors.ink, marginBottom: 6 },
  fieldUnit: { fontFamily: fonts.sans, color: colors.inkMuted },
  // The same box as the sign-in fields (LoginScreen).
  input: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.hair,
    paddingHorizontal: 16,
    paddingVertical: 15,
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.ink,
  },
  inputFocused: { borderColor: colors.ink },
  inputError: { borderColor: colors.rust },
  how: { ...textType.meta, marginTop: 6 },
  error: { fontFamily: fonts.sansMedium, fontSize: 13, lineHeight: 18, color: colors.rust, marginTop: 4 },

  button: {
    borderRadius: radius.full,
    backgroundColor: colors.rust,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: spacing.micro,
  },
  buttonText: { fontFamily: fonts.sansMedium, fontSize: 14, letterSpacing: 0.4, color: colors.white },
  privacy: { ...textType.meta, textAlign: 'center', marginTop: spacing.sm },

  result: {
    marginTop: spacing.lg,
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.hair,
  },
  resultTitle: { fontFamily: fonts.serif, fontSize: 28, lineHeight: 34, color: colors.ink },
  resultSummary: { ...textType.body, fontSize: 14, lineHeight: 22, color: colors.inkMuted, marginTop: 4 },
  resultHeading: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 14,
    color: colors.ink,
    marginTop: spacing.md,
    marginBottom: 8,
  },
  li: { flexDirection: 'row', gap: 10, marginBottom: 8, paddingLeft: 2 },
  liDot: { fontFamily: fonts.sans, color: colors.camel, fontSize: 16, lineHeight: 22 },
  liText: { ...textType.body, fontSize: 14, lineHeight: 22, color: colors.inkMuted, flex: 1 },
  resultNote: { ...textType.body, fontSize: 13, lineHeight: 20, color: colors.inkMuted, marginTop: spacing.sm },
  link: { fontFamily: fonts.sansMedium, color: colors.rust, textDecorationLine: 'underline' },
  reset: { alignSelf: 'flex-start', paddingVertical: 10, marginTop: 4 },
  resetText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.ink, textDecorationLine: 'underline' },
});
