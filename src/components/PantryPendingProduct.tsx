import { useContext, useMemo, useRef, useEffect } from 'react';
import { View, type StyleProp, type ViewStyle, type ImageStyle } from 'react-native';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';
import ProductImage from './ProductImage';
import { PagerGestureContext } from './bottom-tabs-pager/PagerGestureContext';
import { useTranslation } from '../context/LanguageContext';
import type { PantryItem } from '../lib/pantryLayout';

/** Keep the gesture mounted in the tray while its floating image crosses the screen. */
export default function PantryPendingProduct({ item, disabled, testID, style, imageStyle, scrollGesture, onStart, onMove, onEnd, onSelect }: {
  scrollGesture?: GestureType;
  item: PantryItem;
  disabled: boolean;
  testID: string;
  style: StyleProp<ViewStyle>;
  imageStyle: StyleProp<ImageStyle>;
  onStart: (item: PantryItem, x: number, y: number) => void;
  onMove: (x: number, y: number, instanceId: string) => void;
  onEnd: (x: number, y: number, success: boolean, instanceId: string) => void;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const pager = useContext(PagerGestureContext);
  const active = useRef(false);
  const currentItem = useRef(item);
  useEffect(() => { currentItem.current = item; }, [item]);
  const gesture = useMemo(() => {
    const pan = Gesture.Pan().enabled(!disabled).activateAfterLongPress(350).maxPointers(1).runOnJS(true)
      .onStart(event => { active.current = true; onStart(currentItem.current, event.absoluteX, event.absoluteY); })
      .onUpdate(event => { if (active.current) onMove(event.absoluteX, event.absoluteY, currentItem.current.instanceId); })
      .onFinalize((event, success) => {
        if (!active.current) return;
        active.current = false;
        onEnd(event.absoluteX, event.absoluteY, success, currentItem.current.instanceId);
      });
    if (scrollGesture) pan.blocksExternalGesture(scrollGesture);
    if (pager) pan.blocksExternalGesture(pager);
    return pan;
  }, [disabled, onStart, onMove, onEnd, pager, scrollGesture]);
  return <GestureDetector gesture={gesture}>
    <View testID={testID} style={style} collapsable={false} accessible accessibilityRole="button"
      accessibilityLabel={item.product.name} accessibilityHint={t('pantry.pendingDragHint')}
      accessibilityState={{ disabled }} onAccessibilityTap={disabled ? undefined : onSelect}>
      <ProductImage uri={item.product.illustrationUrl} style={imageStyle} transparentBackground />
    </View>
  </GestureDetector>;
}
