/**
 * Photographs that may stand for a trend.
 *
 * The owner's rules for a trend's cover photo (2026-12-10): a neutral
 * background; a front or side view, never the back; one person at most;
 * and, when the photo is of the product alone, the whole product in frame.
 * Nothing in a photo's URL says whether it meets them, so every photo here
 * was looked at on a proof sheet (2026-12-10) and is listed only if it does.
 * A photo that is not listed is never used as a cover: the trend then shows
 * another piece, or no photo at all.
 *
 * How the list was made: each catalogue photo's border was measured, the
 * ones with a plain, unsaturated border were laid out on proof sheets, and
 * each of those was passed or failed by eye. Dark backdrops, coloured
 * backdrops, outdoor scenes, back views and cut-off products failed.
 *
 * Keyed by the Unsplash photo id (the same photo can illustrate a catalogue
 * row and a trend's seeded piece). The comment names the catalogue row it
 * was checked on.
 *
 *   shows  - 'worn': a person wearing the piece. 'alone': the piece itself.
 *   ratio  - width / height of the photo.
 *   ground - the photo's own background colour, measured at its border; a
 *            frame that is not the photo's shape is filled with it, so the
 *            whole photo can be shown without a visible edge.
 *
 * To add a photo: look at it first. Never list one unseen.
 */

export interface PhotoTag {
  shows: 'worn' | 'alone';
  ratio: number;
  ground: string;
}

export const PHOTO_TAGS: Record<string, PhotoTag> = {
  '1620786514684-ff35b5aae55e': { shows: 'alone', ratio: 1.158, ground: '#F7F7F7' }, // a004 Leather Crossbody Camera Bag
  '1713425884390-822861ab69a8': { shows: 'alone', ratio: 0.708, ground: '#F6F5FE' }, // a007 Burgundy Suede Barrel Bag
  '1691480250099-a63081ecfcb8': { shows: 'alone', ratio: 1.000, ground: '#FFFFFF' }, // a009 Leather Satchel
  '1691256676359-20e5c6d4bc92': { shows: 'alone', ratio: 1.000, ground: '#A8A8A8' }, // a015 Baseball Cap
  '1572635196237-14b3f281503f': { shows: 'alone', ratio: 1.000, ground: '#F8F8F8' }, // a020 Wayfarer Sunglasses
  '1615655114865-4cc1bda5901e': { shows: 'alone', ratio: 1.333, ground: '#C5C3BF' }, // a021 Chunky Hoop Earrings
  '1711443982852-b3df5c563448': { shows: 'alone', ratio: 0.800, ground: '#B3B3B2' }, // a031 Braided Leather Belt
  '1622560480654-d96214fdc887': { shows: 'alone', ratio: 0.667, ground: '#DACFD9' }, // a034 Leather Backpack
  '1584036553516-bf83210aa16c': { shows: 'alone', ratio: 0.655, ground: '#F6F6F6' }, // a042 Browline Sunglasses
  'p-a051': { shows: 'alone', ratio: 0.733, ground: '#EFF1F0' }, // a051 Stevie - Black
  'p-a052': { shows: 'alone', ratio: 0.733, ground: '#EFF1F0' }, // a052 Stevie - Tortoiseshell / Brown
  'p-a053': { shows: 'alone', ratio: 0.733, ground: '#EFF1F0' }, // a053 Presley - Tort/ Blue Fade
  'p-a054': { shows: 'alone', ratio: 0.733, ground: '#EFF1F0' }, // a054 Mae - Black/ Light Pink
  'p-a055': { shows: 'alone', ratio: 0.733, ground: '#EFF1F0' }, // a055 Kent - Gold/ Brown
  '1752386223406-b3d94092d790': { shows: 'alone', ratio: 1.000, ground: '#DBD8E0' }, // a057 Suede Belt
  '1758542988969-39a10168b2ce': { shows: 'alone', ratio: 0.750, ground: '#F3F3F3' }, // a060 Slouchy East-West Shoulder Bag
  '1664151101806-b5ce45e37fb1': { shows: 'alone', ratio: 0.872, ground: '#E4E4E1' }, // a110 Wax Print Ring-Handle Tote
  '1544816155-12df9643f363': { shows: 'alone', ratio: 0.667, ground: '#C1C7CD' }, // a112 Canvas Tote Bag
  '1572196284554-4e321b0e7e0b': { shows: 'alone', ratio: 0.667, ground: '#F7F7F6' }, // a114 Cotton Canvas Tote
  '1601244005535-a48d21d951ac': { shows: 'alone', ratio: 0.662, ground: '#D7D8D8' }, // a136 Paisley Hair Scarf
  '1779153457153-6a7f6d2e098c': { shows: 'worn', ratio: 0.667, ground: '#BDC5C4' }, // a138 Printed Headscarf
  '1614179689702-355944cd0918': { shows: 'alone', ratio: 0.750, ground: '#E3E3E3' }, // a142 Structured Leather Tote
  '1575032617751-6ddec2089882': { shows: 'alone', ratio: 0.800, ground: '#EDE9E8' }, // a143 Burgundy Croc Top-Handle Bag
  '1683921470299-b8f0f3331657': { shows: 'alone', ratio: 0.634, ground: '#C6C4C1' }, // a146 Structured Top-Handle Bag
  '1653491239842-ad464d06c926': { shows: 'alone', ratio: 0.667, ground: '#DFE0E3' }, // a152 Woven Leather Backpack
  '1615197419962-90f21da0956d': { shows: 'alone', ratio: 0.667, ground: '#BBAFA6' }, // a155 Gold Chandelier Earrings
  '1760624294535-40dfdc84a48f': { shows: 'worn', ratio: 0.800, ground: '#EAEBED' }, // a163 Soft Leather Tote
  '1722510825571-8cdd1fe98ba4': { shows: 'alone', ratio: 0.750, ground: '#C6C7C9' }, // a171 Pearl Beaded Bag
  '1687825515654-23620796760c': { shows: 'worn', ratio: 0.667, ground: '#B5B1B1' }, // b005 Wide-Leg Trousers
  '1743356914615-66062f1850e6': { shows: 'worn', ratio: 0.800, ground: '#C7CBCC' }, // b019 Denim Maxi Skirt
  '1789110854236-8de32351d62a': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b022 Wide-Leg Paperbag Jeans
  '1779153457047-f8ea1653f517': { shows: 'worn', ratio: 0.667, ground: '#D6D7D6' }, // b023 Bootcut Jeans
  '1785273751457-cb87f6d20ab6': { shows: 'worn', ratio: 0.800, ground: '#908C88' }, // b025 High-Rise Straight Jeans
  '1789111161026-1763989e210c': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b027 Cropped Wide Trousers
  '1789110854331-6d3cabfef781': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b028 Paperbag Waist Trousers
  '1789110520164-2389992e5d0f': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b033 Fleece Joggers
  '1789110519765-58b53b0b05d7': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b038 Button-Front Denim Mini Skirt
  '1789110520495-8f1b8545c0ff': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b043 Cargo Joggers
  '1789110854083-e4752bded644': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b050 Striped Wide-Leg Trousers
  '1789110520143-9f54f069b43f': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b052 Cropped Linen Culottes
  '1789110520410-4fce7246f844': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b059 Linen Wide-Leg Trousers
  '1767631338127-8cd80ee2f9df': { shows: 'worn', ratio: 0.704, ground: '#C6C6C6' }, // b101 High-Waist Pleated Trousers
  '1789110854083-ae8c8ad4086f': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b107 Floral Palazzo Pants
  '1789110520500-de902eeb2b16': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b108 Tropical Print Palazzo Pants
  '1706177208693-2e3c68e5f0f2': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b118 Satin Track Pants
  '1789110520148-bb52ba37759b': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b119 Linen Drawstring Trousers
  '1789110520406-ebee1a8b4f23': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // b120 Cropped Wide-Leg Linen Pants
  '1639818023520-ab4c21c5892b': { shows: 'worn', ratio: 0.714, ground: '#DCDBD9' }, // b124 Linen Wrap Midi Skirt
  '1601762845238-ddbe21be9b32': { shows: 'worn', ratio: 0.667, ground: '#F3F3F4' }, // b128 Pleated Barrel-Leg Trousers
  '1789110853872-f416085557fa': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // d002 Belted Shirt Dress
  '1789110520302-3df8ce0410f0': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // d003 Belted Linen Dress
  '1667890786367-85853fa47a34': { shows: 'worn', ratio: 0.667, ground: '#D4DEE5' }, // d011 T-Shirt Dress
  '1687275161342-8699c61e4364': { shows: 'alone', ratio: 0.800, ground: '#D3CBCD' }, // d012 Ribbed Turtleneck Sweater Dress
  '1789111161016-795db6925e99': { shows: 'worn', ratio: 0.667, ground: '#FFFFFF' }, // d024 Sleeveless Shirt Dress
  '1726591383658-37fc19442523': { shows: 'worn', ratio: 0.800, ground: '#EEE7DC' }, // d033 Longline Linen Shirt Dress
  '1585487000160-6ebcfceb0d03': { shows: 'worn', ratio: 0.748, ground: '#DFDFE1' }, // d101 Burgundy Corduroy Shirt Dress
  '1724412665971-114bd351a42d': { shows: 'worn', ratio: 0.652, ground: '#CEBEAD' }, // d106 Embroidered Trim Abaya
  '1760083545495-b297b1690672': { shows: 'worn', ratio: 0.600, ground: '#EEEEEE' }, // d107 Belted Crepe Abaya
  '1752794673269-dc356838c5fd': { shows: 'worn', ratio: 0.667, ground: '#DFE4E3' }, // d108 Flowing Abaya
  '1601653233006-5c9fd30eab12': { shows: 'worn', ratio: 0.667, ground: '#FAFAFA' }, // d117 Ankara Print Gown
  '1603219527847-24c87f552a77': { shows: 'alone', ratio: 0.667, ground: '#E3E1DF' }, // ma005 Leather Briefcase
  '1763034179057-acad3a072568': { shows: 'alone', ratio: 0.845, ground: '#DFDFDF' }, // ma105 Slim Laptop Briefcase
  '1592878904946-b3cd8ae243d0': { shows: 'worn', ratio: 1.000, ground: '#878584' }, // mo001 Check Cotton Blazer
  '1619603364904-c0498317e145': { shows: 'worn', ratio: 0.667, ground: '#D3C6BF' }, // mo002 Wool Topcoat
  '1772798921669-0f6e1f6f032d': { shows: 'worn', ratio: 0.667, ground: '#BFC7CC' }, // mo007 Quilted Jacket
  '1649058047388-b49c028df9ac': { shows: 'worn', ratio: 0.779, ground: '#BBD0CE' }, // mo032 Canvas Chore Jacket
  '1624548140129-74786c5f1279': { shows: 'alone', ratio: 0.667, ground: '#D7D7D7' }, // mo033 Sherpa Collar Bomber
  '1575862469245-c43f1b89bee1': { shows: 'worn', ratio: 0.667, ground: '#F5F5F5' }, // mo107 Suede Zip Jacket
  '1619603364937-8d7af41ef206': { shows: 'worn', ratio: 0.667, ground: '#E5D9D2' }, // mo116 Camel Overcoat
  '1575862980084-cd0645edddba': { shows: 'worn', ratio: 0.667, ground: '#F2F2F2' }, // mo117 Single-Breasted Trench Coat
  '1777987601447-266e128de448': { shows: 'alone', ratio: 0.667, ground: '#8A8A89' }, // ms002 Penny Loafers
  '1662541089338-c7d53b88be70': { shows: 'alone', ratio: 1.500, ground: '#C5C5E2' }, // ms013 Suede Driving Loafers
  '1711356240240-2516c04b3585': { shows: 'alone', ratio: 0.800, ground: '#B5B4B4' }, // ms110 Woven Leather Loafers
  '1740711152088-88a009e877bb': { shows: 'alone', ratio: 1.000, ground: '#F6F6F6' }, // mt012 Navy Linen Shirt
  '1591224615614-e300d72e37c5': { shows: 'worn', ratio: 0.777, ground: '#C2BEBB' }, // mt017 Striped Breton Tee
  '1746813628894-aa354c6d6565': { shows: 'worn', ratio: 0.667, ground: '#E2E1E1' }, // mt031 Floral Camp Collar Shirt
  '1642886512785-b5fee9faad7f': { shows: 'worn', ratio: 0.800, ground: '#E0DEDF' }, // mt101 Burgundy Ribbed Turtleneck
  '1719650979576-72055a21a658': { shows: 'worn', ratio: 0.667, ground: '#A6978D' }, // mt113 Grandad-Collar Linen Shirt
  '1611308725032-74f0a551d018': { shows: 'alone', ratio: 0.726, ground: '#A3A3A3' }, // o003 Packable Rain Anorak
  '1544022613-e87ca75a784a': { shows: 'worn', ratio: 0.667, ground: '#CBC7C0' }, // o008 Utility Field Jacket
  '1608234808654-2a8875faa7fd': { shows: 'worn', ratio: 0.777, ground: '#DAD9D8' }, // o015 Oversized Check Blazer
  '1654512697681-8434b50096dd': { shows: 'worn', ratio: 0.800, ground: '#DADCD8' }, // o016 Tailored Blazer
  '1678884399113-0a2b079a31f5': { shows: 'worn', ratio: 0.667, ground: '#969C99' }, // o017 Puffer Jacket
  '1591047139829-d91aecb6caea': { shows: 'alone', ratio: 0.750, ground: '#CCCACB' }, // o030 Rust Bomber Jacket
  '1582899172667-222140a15e58': { shows: 'worn', ratio: 0.750, ground: '#E0DFDC' }, // o106 Glen Check Double-Breasted Blazer
  '1628606919484-28c3b32543b3': { shows: 'worn', ratio: 0.667, ground: '#D8DDE0' }, // o116 Striped Linen Blazer
  '1625860191460-10a66c7384fb': { shows: 'alone', ratio: 0.800, ground: '#EFF1F0' }, // s002 Minimalist Leather Sneakers
  '1676121270762-47c8d3a7b9d5': { shows: 'alone', ratio: 1.676, ground: '#D6D5D4' }, // s005 Suede Horsebit Loafers
  '1763661300203-aa3e2702f510': { shows: 'alone', ratio: 0.693, ground: '#D3DDDE' }, // s014 Knee-High Leather Boots
  '1709258228137-19a8c193be39': { shows: 'alone', ratio: 0.880, ground: '#46464B' }, // s053 Retro Running Sneakers
  '1748341545593-12c86c6ab718': { shows: 'worn', ratio: 0.647, ground: '#F7F3EE' }, // s104 Suede Lug-Sole Loafers
  '1605445175147-8d2340ea9065': { shows: 'alone', ratio: 0.667, ground: '#C5C1BE' }, // s105 Two-Strap Leather Sandals
  '1712512343634-f64161d3daa6': { shows: 'alone', ratio: 0.667, ground: '#DAD6D5' }, // s115 Pointed Suede Flats
  '1560769629-975ec94e6a86': { shows: 'alone', ratio: 0.800, ground: '#D3CFCC' }, // s120 Retro Runner Sneakers
  '1789110519446-77822570546e': { shows: 'alone', ratio: 0.667, ground: '#FFFFFF' }, // s131 Suede Block-Heel Mules
  '1605131546231-a5f385db4a6b': { shows: 'alone', ratio: 0.800, ground: '#E5E0E3' }, // t012 Button Cardigan
  '1675537107203-d5acc2463d3f': { shows: 'worn', ratio: 0.667, ground: '#D7D6D5' }, // t026 Ribbed Fitted Tank
  '1601379327928-bedfaf9da2d0': { shows: 'alone', ratio: 0.667, ground: '#C6C6C6' }, // t029 Cashmere Crewneck
  '1785273751508-ec5ab6b61270': { shows: 'worn', ratio: 0.667, ground: '#858280' }, // t036 Rib Knit Tank
  '1596755094514-f87e34085b2c': { shows: 'alone', ratio: 0.667, ground: '#C6C6C6' }, // t043 Dotted Chambray Shirt
  '1434389677669-e08b4cac3105': { shows: 'alone', ratio: 0.696, ground: '#C9CACB' }, // t058 Crochet Knit Top
  '1618354691373-d851c5c3a990': { shows: 'alone', ratio: 0.714, ground: '#FFFFFF' }, // t060 Graphic Logo Tee
  '1550639525-c97d455acf70': { shows: 'worn', ratio: 0.733, ground: '#878686' }, // t061 Fitted Turtleneck
  'p-t071': { shows: 'worn', ratio: 1.000, ground: '#E8E9ED' }, // t071 Cross Back Padded Running Bra
  'p-t072': { shows: 'worn', ratio: 1.000, ground: '#FEFFFF' }, // t072 Cross Back Sports Bra - White
  'p-t073': { shows: 'worn', ratio: 0.800, ground: '#FFFFFF' }, // t073 Adjustable Strap Front Zip Sports Bra
  'p-t074': { shows: 'worn', ratio: 0.746, ground: '#FEFEFE' }, // t074 Medium Support Workout Bras - Mauve
  'p-t075': { shows: 'worn', ratio: 0.746, ground: '#F8F9F9' }, // t075 Halter Tank Top with Built-in Bra - Color Block
  'p-t076': { shows: 'worn', ratio: 0.746, ground: '#FFFEFE' }, // t076 Halter Tank Top with Built-in Bra - Brown
  'p-t077': { shows: 'worn', ratio: 1.000, ground: '#E5E9EB' }, // t077 Seamless Crew Neck Long Sleeve
  'p-t078': { shows: 'worn', ratio: 1.000, ground: '#E4E8EA' }, // t078 Seamless Thumbhole Black Long-Sleeve Shirt
  'p-t079': { shows: 'worn', ratio: 1.000, ground: '#FFFFFF' }, // t079 Seamless Thumbhole Long Sleeve - Light Blue
  '1652953338411-5d9ccc011c83': { shows: 'worn', ratio: 0.667, ground: '#F5F5F5' }, // t107 Embroidered Tunic Blouse
  '1738651875581-b0b8454ca3d2': { shows: 'worn', ratio: 0.800, ground: '#F1EDDE' }, // t109 Striped Rugby Shirt
  '1785354823077-e57466db6b42': { shows: 'worn', ratio: 0.667, ground: '#F0F0EE' }, // t117 Sheer Printed Mesh Top
  '1608234807905-4466023792f5': { shows: 'worn', ratio: 0.750, ground: '#DBDADA' }, // t121 Tie-Neck Chiffon Blouse
  '1622113811634-93941531166d': { shows: 'worn', ratio: 0.800, ground: '#D2D5D2' }, // t128 Relaxed Linen Co-ord
};
