/* Reanimated shared values are UI-runtime handles, updated from effects. */
/* eslint-disable react-hooks/immutability */
import { memo, useEffect, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import PantrySnowCap from './PantrySnowCap';
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { fonts } from '../constants/typography';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useTranslation } from '../context/LanguageContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { PANTRY_MAX_SHELF_NAME_LENGTH, type PantryShelfLabel as ShelfLabel } from '../lib/pantryLayout';
import GroupIconPickerSheet from './GroupIconPickerSheet';
import PantryWoodSign from './PantryWoodSign';

interface Props {
  index: number;
  label?: ShelfLabel;
  editing: boolean;
  ropeLength?: number;
  contentInset?: number;
  finish?: 'wood' | 'ice';
  testIDPrefix?: string;
  onRemoveShelf?: (index: number) => void;
  onInsertShelfBelow?: (index: number) => void;
  onChange: (index: number, label: ShelfLabel | null) => void;
}

function PantryShelfLabel({ index, label, editing, ropeLength = 0, contentInset = 0, finish = 'wood', testIDPrefix = 'pantry', onChange, onInsertShelfBelow, onRemoveShelf }: Props) {
  const { t } = useTranslation();
  const { scheme } = useTheme();
  const styles = useThemedStyles(themedStyles);
  const [choosingEmoji, setChoosingEmoji] = useState(false);
  const [focusNew, setFocusNew] = useState(false);
  const [nameFocused, setNameFocused] = useState(false);
  useEffect(() => { if (!editing) setNameFocused(false); }, [editing]);
  const proposeLabel = (next: ShelfLabel) => {
    onChange(index, {
      ...next, name: next.name.replace(/[\r\n]/g, '').slice(0, PANTRY_MAX_SHELF_NAME_LENGTH),
    });
  };
  const reducedMotion = useReducedMotion();
  const editProgress = useSharedValue(editing ? 1 : 0);
  useEffect(() => {
    cancelAnimation(editProgress);
    editProgress.value = reducedMotion ? (editing ? 1 : 0)
      : withTiming(editing ? 1 : 0, { duration: 360, easing: Easing.inOut(Easing.cubic) });
    return () => cancelAnimation(editProgress);
  }, [editing, reducedMotion, editProgress]);
  const signWidthStyle = useAnimatedStyle(() => ({ maxWidth: `${76 + 24 * editProgress.value}%` as `${number}%` }));
  const actionsStyle = useAnimatedStyle(() => ({ width: 64 * editProgress.value,
    marginRight: 4 * editProgress.value, opacity: editProgress.value }));
  const hasLabel = Boolean(label);
  const [lastLabel, setLastLabel] = useState<ShelfLabel | null>(label ?? null);
  const [lastRopeLength, setLastRopeLength] = useState(ropeLength);
  const signOpacity = useSharedValue(hasLabel ? 1 : 0);
  const addOpacity = useSharedValue(hasLabel ? 0 : 1);
  const swing = useSharedValue(0);
  const signFadeStyle = useAnimatedStyle(() => ({ opacity: signOpacity.value,
    transform: [{ translateY: reducedMotion ? 0 : -5 * (1 - signOpacity.value) },
      { scale: reducedMotion ? 1 : 0.96 + 0.04 * signOpacity.value }, { rotate: `${swing.value}deg` }] }));
  const addFadeStyle = useAnimatedStyle(() => ({ opacity: addOpacity.value }));
  useEffect(() => {
    if (label) {
      setLastLabel(label);
      setLastRopeLength(ropeLength);
    }
  }, [label, ropeLength]);
  useEffect(() => {
    cancelAnimation(signOpacity);
    cancelAnimation(addOpacity);
    if (reducedMotion) {
      signOpacity.value = hasLabel ? 1 : 0;
      addOpacity.value = hasLabel ? 0 : 1;
      if (!hasLabel) setLastLabel(null);
    } else {
      signOpacity.value = withTiming(hasLabel ? 1 : 0, {
        duration: hasLabel ? 420 : 340, easing: Easing.inOut(Easing.cubic),
      }, (finished) => {
        if (finished && !hasLabel) runOnJS(setLastLabel)(null);
      });
      addOpacity.value = withTiming(hasLabel ? 0 : 1, { duration: 340, easing: Easing.inOut(Easing.cubic) });
    }
    return () => {
      cancelAnimation(signOpacity);
      cancelAnimation(addOpacity);
    };
  }, [hasLabel, reducedMotion, signOpacity, addOpacity]);
  useEffect(() => {
    cancelAnimation(swing);
    if (!editing || !hasLabel || reducedMotion) {
      swing.value = 0;
      return;
    }
    swing.value = -2;
    swing.value = withSequence(
      withTiming(0.8, { duration: 230, easing: Easing.out(Easing.cubic) }),
      withTiming(-0.3, { duration: 180, easing: Easing.out(Easing.quad) }),
      withTiming(0, { duration: 210, easing: Easing.out(Easing.quad) }),
    );
    return () => cancelAnimation(swing);
  }, [editing, hasLabel, reducedMotion, swing]);
  const ice = finish === 'ice';
  const dark = scheme === 'dark';
  const actionInk = dark ? '#B9DDFF' : '#245FAD';
  const ink = ice ? (dark ? '#E8F5FF' : '#1E4866') : (dark ? '#FFF4E3' : '#49311E');
  const signInk = ice ? ink : '#49311E';
  const location = t('pantry.shelfLocation', { number: index + 1 });
  const displayedLabel = label ?? lastLabel;
  if (!displayedLabel && !editing) return null;
  return <View style={[styles.labelRow, { paddingHorizontal: contentInset }, editing && styles.removableLabelRow]}>

    {editing && <Animated.View style={[styles.addLayer, addFadeStyle]} pointerEvents={hasLabel ? 'none' : 'auto'}>
      <Pressable testID={`${testIDPrefix}-add-label-${index}`}
        accessibilityRole="button" accessibilityLabel={t('pantry.addShelfLabel', { number: index + 1 })}
        accessibilityElementsHidden={hasLabel} importantForAccessibility={hasLabel ? 'no-hide-descendants' : 'auto'}
        onPress={() => { setFocusNew(true); onChange(index, { name: '', emoji: null }); }}
        style={({ pressed }) => [styles.add, pressed && styles.actionPressed]}>
        <View style={[styles.actionSurface, styles.addIcon, dark && styles.darkActionSurface]} pointerEvents="none">
          <Ionicons name="pricetag-outline" size={21} color={actionInk} />
          <View style={styles.addBadge}><Ionicons name="add" size={12} color="#FFFFFF" /></View>
        </View>
      </Pressable>
    </Animated.View>}
    {displayedLabel && <Animated.View style={[styles.signLayer, signFadeStyle, { transformOrigin: 'top center' }]}
      pointerEvents={hasLabel ? 'auto' : 'none'}>
      <Animated.View testID={`${testIDPrefix}-shelf-label-${index}`} style={[styles.sign, signWidthStyle]}
        accessible={!editing && hasLabel} accessibilityLabel={editing || !hasLabel ? undefined
          : `${location}: ${displayedLabel.emoji ?? ''} ${displayedLabel.name.trim() || location}`}>
        {ice ? <View pointerEvents="none" accessible={false}
          style={[StyleSheet.absoluteFill, styles.iceSign, { backgroundColor: dark ? '#294F69' : '#EEF8FD',
            borderColor: dark ? '#6E9BB7' : '#83B2CC' }]}>
          {(['left', 'right'] as const).map((side) => <View key={side} style={[styles.iceHanger, { [side]: 12 },
            { top: -(hasLabel ? ropeLength : lastRopeLength), height: hasLabel ? ropeLength : lastRopeLength }]} />)}
          <PantrySnowCap index={index} dark={dark} />
          <View style={[styles.iceGlint, { backgroundColor: dark ? '#A4D5EE' : '#C2E5F5' }]} />
        </View> : <PantryWoodSign dark={dark} ropeLength={hasLabel ? ropeLength : lastRopeLength} />}
        <View style={styles.content}>
          {displayedLabel.emoji ? <Text style={[styles.name, { color: signInk }]} accessible={false}>{`${displayedLabel.emoji}  `}</Text> : null}
          {/* The invisible text gives the overlaid input its natural width as the name changes. */}
          <View style={styles.nameField}>
            <Text style={[styles.name, styles.nameMeasure]} numberOfLines={1} accessible={false}
              accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {displayedLabel.name || location}
            </Text>
          {(!editing || !nameFocused) && <Text style={[styles.name, styles.readName, { color: signInk }]} numberOfLines={1}
            adjustsFontSizeToFit minimumFontScale={0.5} accessible={false}>{displayedLabel.name || location}</Text>}
          <TextInput testID={`${testIDPrefix}-label-name-${index}`} style={[styles.name, styles.input, !editing && styles.hidden, { color: nameFocused ? signInk : 'transparent' }]}
            value={displayedLabel.name} onChangeText={(name) => { if (label) proposeLabel({ ...displayedLabel, name }); }}
            editable={editing && hasLabel} accessible={editing && hasLabel} pointerEvents={editing && hasLabel ? 'auto' : 'none'}
            autoFocus={focusNew && hasLabel} onFocus={() => { setFocusNew(false); setNameFocused(true); }} onBlur={() => setNameFocused(false)} selectTextOnFocus
            maxLength={PANTRY_MAX_SHELF_NAME_LENGTH} returnKeyType="done" multiline={false}
            accessibilityLabel={t('pantry.shelfName', { number: index + 1 })}
            placeholder={location} placeholderTextColor={nameFocused ? (ice ? (dark ? '#A7C8DC' : '#52788F') : '#82664A') : 'transparent'} />
          </View>
        </View>
        {/* Editing actions only take space while visible. */}
        <Animated.View style={[styles.actions, actionsStyle]} pointerEvents={editing && hasLabel ? 'auto' : 'none'}
          accessibilityElementsHidden={!editing || !hasLabel} importantForAccessibility={editing && hasLabel ? 'auto' : 'no-hide-descendants'}>
          <Pressable testID={`${testIDPrefix}-label-emoji-${index}`} style={styles.iconButton}
            accessibilityRole="button" accessibilityLabel={t('pantry.shelfEmoji')}
            onPress={() => { Keyboard.dismiss(); setChoosingEmoji(true); }}>
            <Ionicons name="happy-outline" size={18} color={ink} />
          </Pressable>
          <Pressable testID={`${testIDPrefix}-remove-label-${index}`} style={styles.iconButton}
            accessibilityRole="button" accessibilityLabel={t('pantry.removeShelfLabel', { number: index + 1 })}
            onPress={() => { Keyboard.dismiss(); onChange(index, null); }}>
            <Ionicons name="close" size={18} color={ink} />
          </Pressable>
        </Animated.View>
      </Animated.View>
    </Animated.View>}
    {editing && onInsertShelfBelow && <Pressable testID={`${testIDPrefix}-insert-shelf-below-${index}`}
      accessibilityRole="button" accessibilityLabel={t('pantry.insertShelfBelow', { number: index + 1 })}
      onPress={() => { Keyboard.dismiss(); onInsertShelfBelow(index); }}
      style={({ pressed }) => [styles.insertShelf, onRemoveShelf ? styles.insertBesideRemove : styles.insertBelow, pressed && styles.actionPressed]}>
      <View style={[styles.actionSurface, styles.insertShelfIcon, dark && styles.darkActionSurface]} pointerEvents="none">
        <Ionicons name="add" size={21} color={actionInk} />
      </View>
    </Pressable>}
    {editing && onRemoveShelf && <Pressable testID={`${testIDPrefix}-remove-shelf-${index}`}
      accessibilityRole="button" accessibilityLabel={t('pantry.removeShelf', { number: index + 1 })}
      onPress={() => { Keyboard.dismiss(); onRemoveShelf(index); }}
      style={({ pressed }) => [styles.insertShelf, styles.removeShelf, pressed && styles.pressed]}>
      <View style={styles.removeShelfIcon}>
        <Ionicons name="trash-outline" size={16} color="#FFFFFF" />
      </View>
    </Pressable>}
    {choosingEmoji && editing && label && displayedLabel && <GroupIconPickerSheet visible selectedIcon={displayedLabel.emoji} busy={false}
      titleText={t('pantry.shelfEmoji')} subtitleText={location}
      optionAccessibilityLabel={t('pantry.shelfEmojiOption')}
      onSave={(emoji) => { onChange(index, { ...displayedLabel, emoji }); setChoosingEmoji(false); }}
      onClose={() => setChoosingEmoji(false)} />}
  </View>;
}

export default memo(PantryShelfLabel);

const themedStyles = () => StyleSheet.create({
  add: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  actionSurface: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, transform: [{ scale: 0.85 }],
    borderColor: '#78A8DC', backgroundColor: '#F5FAFF', shadowColor: '#163A60',
    shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.18, shadowRadius: 3, elevation: 3 },
  darkActionSurface: { backgroundColor: '#17324D', borderColor: '#83B6EB' },
  addIcon: { width: 36, height: 36, borderRadius: 18 },
  addBadge: { position: 'absolute', right: -2, bottom: -2, width: 16, height: 16,
    borderRadius: 8, backgroundColor: '#245FAD', borderWidth: 1, borderColor: '#F5FAFF',
    alignItems: 'center', justifyContent: 'center' },
  insertShelf: { position: 'absolute', right: 0, top: -4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  insertBesideRemove: { right: 44, top: 40 },
  insertBelow: { top: 40 },
  insertShelfIcon: { width: 36, height: 36, borderRadius: 18 },
  removeShelf: { top: 40 },
  removeShelfIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#B52B32', alignItems: 'center', justifyContent: 'center' },
  iceSign: { borderRadius: 18, borderWidth: 1, borderTopWidth: 0, borderBottomWidth: 2,
    shadowColor: '#326780', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.16, shadowRadius: 3, elevation: 2 },
  iceHanger: { position: 'absolute', width: 2, backgroundColor: '#83B2CC' },
  iceGlint: { position: 'absolute', bottom: 4, left: 14, width: 12, height: 2, borderRadius: 2, opacity: 0.7 },
  labelRow: { width: '100%', height: 36, position: 'relative', alignItems: 'center', justifyContent: 'center' },
  removableLabelRow: { height: 84, justifyContent: 'flex-start' },
  addLayer: { position: 'absolute', left: 0, top: -4 },
  signLayer: { width: '100%', alignItems: 'center', justifyContent: 'center' },
  sign: { height: 36, minWidth: 96, maxWidth: '76%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  content: { flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 4 },
  name: { fontSize: 15, lineHeight: 20, fontFamily: fonts.semibold, includeFontPadding: false },
  nameField: { flexShrink: 1, minWidth: 24 },
  nameMeasure: { opacity: 0 },
  readName: { position: 'absolute', top: 0, left: 0, right: 0 },
  input: { position: 'absolute', top: 0, left: 0, right: 0, height: 20, padding: 0, textAlign: 'left', textAlignVertical: 'center' },
  actions: { flexDirection: 'row', overflow: 'hidden', flexShrink: 0 },
  iconButton: { width: 32, height: 36, alignItems: 'center', justifyContent: 'center' },
  hidden: { display: 'none' },
  pressed: { opacity: 0.65 },
  actionPressed: { opacity: 0.8, transform: [{ scale: 0.94 }] },
});
