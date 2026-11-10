// Like the RN classes, these exports provide both a ref type and a component
// value so existing useRef<ScrollViewInstance>/FlatList<Item> consumers keep their types.
/* eslint-disable @typescript-eslint/no-redeclare */
import { createElement, forwardRef, useContext, useMemo, type ReactElement, type RefAttributes } from 'react';
import { FlatList, SectionList, StyleSheet, type FlatListProps, type ScrollViewProps, type ScrollViewInstance, type SectionListProps } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTabBarScroll } from '../../hooks/useTabBarScroll';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { PagerGestureContext } from './PagerGestureContext';
import { FlashList, type FlashListProps, type FlashListRef } from '@shopify/flash-list';

// Always returns a gesture: the pager context is null while a tab is not
// focused, and swapping `list` for `<GestureDetector>{list}</GestureDetector>`
// when it gains focus changes the parent element type, so React remounted the
// whole list (every product image flashed empty on the first view of a tab).
// A detector that is always present only swaps its gesture relations.
function useScrollGesture(horizontal?: boolean | null) {
  const pager = useContext(PagerGestureContext);
  return useMemo(() => {
    const native = Gesture.Native();
    if (!pager) return native;
    // Existing horizontal carousels keep their own gesture; vertical feeds yield
    // only when the pager has positively recognized a horizontal drag.
    return horizontal ? native.blocksExternalGesture(pager) : native.requireExternalGestureToFail(pager);
  }, [pager, horizontal]);
}

type ScrollBehavior = { /** Only the main vertical content should drive the capsule. */ tabBarScroll?: boolean };
const NativeSectionList = forwardRef<SectionList<unknown>, SectionListProps<unknown>>(function NativeSectionList(props, ref) {
  return <SectionList {...props} ref={ref} />;
});
const AnimatedSectionList = Animated.createAnimatedComponent(NativeSectionList);
// Preserve custom CellRendererComponent support in the public RN wrapper contract.
const AnimatedFlatList = Animated.createAnimatedComponent(FlatList<unknown>);
const NativeRecyclingList = forwardRef<FlashListRef<unknown>, FlashListProps<unknown>>(function NativeRecyclingList(props, ref) {
  return <FlashList {...props} ref={ref} />;
});
const AnimatedRecyclingList = Animated.createAnimatedComponent(NativeRecyclingList);

function useScrollBehavior({ tabBarScroll, ...props }: ScrollViewProps & ScrollBehavior) {
  const enabled = !!tabBarScroll && !props.horizontal;
  const scroll = useTabBarScroll(enabled, props);
  const contentStyle = StyleSheet.flatten(props.contentContainerStyle);
  const paddingBottom = contentStyle?.paddingBottom ?? contentStyle?.paddingVertical ?? contentStyle?.padding ?? 0;
  const budget = typeof paddingBottom === 'number' && paddingBottom >= scroll.spacerBudget ? scroll.spacerBudget : 0;
  return {
    contentContainerStyle: budget > 0 ? [props.contentContainerStyle, { paddingBottom: (paddingBottom as number) - budget }] : props.contentContainerStyle,
    // The spacer replaces exactly the same amount of existing bottom padding.
    spacer: budget > 0 ? <Animated.View pointerEvents="none" accessible={false} style={scroll.spacerStyle} /> : null,
    onScroll: scroll.onScroll,
  };
}
function footerElement(footer: FlatListProps<unknown>['ListFooterComponent'] | null) {
  return typeof footer === 'function' ? createElement(footer) : footer ?? null;
}

export type PagerNativeScrollView = ScrollViewInstance;
export const PagerNativeScrollView = forwardRef<ScrollViewInstance, ScrollViewProps & ScrollBehavior>(function PagerNativeScrollView({ tabBarScroll, ...props }, ref) {
  const gesture = useScrollGesture(props.horizontal);
  const { spacer, ...behavior } = useScrollBehavior({ ...props, tabBarScroll });
  const view = <Animated.ScrollView {...props} ref={ref} {...behavior} scrollEventThrottle={16}
    scrollToOverflowEnabled={false} overScrollMode={props.overScrollMode ?? 'never'}>
    {props.children}{spacer}
  </Animated.ScrollView>;
  return <GestureDetector gesture={gesture}>{view}</GestureDetector>;
});

export type PagerNativeFlatList<ItemT> = FlatList<ItemT>;
export const PagerNativeFlatList = forwardRef<FlatList, FlatListProps<unknown> & ScrollBehavior>(function PagerNativeFlatList({ tabBarScroll, ...props }, ref) {
  const gesture = useScrollGesture(props.horizontal);
  const { spacer, ...behavior } = useScrollBehavior({ ...props, tabBarScroll });
  const list = <AnimatedFlatList {...props} ref={ref} {...behavior} scrollEventThrottle={16}
    scrollToOverflowEnabled={false} overScrollMode={props.overScrollMode ?? 'never'}
    ListFooterComponent={spacer ? <>{footerElement(props.ListFooterComponent)}{spacer}</> : props.ListFooterComponent} />;
  return <GestureDetector gesture={gesture}>{list}</GestureDetector>;
}) as <ItemT>(props: FlatListProps<ItemT> & ScrollBehavior & RefAttributes<FlatList<ItemT>>) => ReactElement;

/** Reutiliza celdas de productos conservando los gestos y scroll del pager. */
export const PagerNativeRecyclingList = forwardRef<FlashListRef<unknown>, FlashListProps<unknown> & ScrollBehavior>(function PagerNativeRecyclingList({ tabBarScroll, ...props }, ref) {
  const gesture = useScrollGesture(props.horizontal);
  const { spacer, ...behavior } = useScrollBehavior({ tabBarScroll, horizontal: props.horizontal ?? false,
    contentContainerStyle: props.contentContainerStyle, onScroll: props.onScroll,
    onScrollBeginDrag: props.onScrollBeginDrag, onScrollEndDrag: props.onScrollEndDrag,
    onMomentumScrollBegin: props.onMomentumScrollBegin, onMomentumScrollEnd: props.onMomentumScrollEnd });
  const list = <AnimatedRecyclingList {...props} ref={ref} {...behavior} scrollEventThrottle={16}
    scrollToOverflowEnabled={false} overScrollMode={props.overScrollMode ?? 'never'}
    ListFooterComponent={spacer ? <>{footerElement(props.ListFooterComponent)}{spacer}</> : props.ListFooterComponent} />;
  return <GestureDetector gesture={gesture}>{list}</GestureDetector>;
}) as <ItemT>(props: FlashListProps<ItemT> & ScrollBehavior & RefAttributes<FlashListRef<ItemT>>) => ReactElement;

export type PagerNativeSectionList<ItemT, SectionT = object> = SectionList<ItemT, SectionT>;
export const PagerNativeSectionList = forwardRef<SectionList<unknown>, SectionListProps<unknown> & ScrollBehavior>(function PagerNativeSectionList({ tabBarScroll, ...props }, ref) {
  const gesture = useScrollGesture(props.horizontal);
  const { spacer, ...behavior } = useScrollBehavior({ ...props, tabBarScroll });
  const list = <AnimatedSectionList {...props} ref={ref} {...behavior} scrollEventThrottle={16}
    scrollToOverflowEnabled={false} overScrollMode={props.overScrollMode ?? 'never'}
    ListFooterComponent={spacer ? <>{footerElement(props.ListFooterComponent)}{spacer}</> : props.ListFooterComponent} />;
  return <GestureDetector gesture={gesture}>{list}</GestureDetector>;
}) as <ItemT, SectionT = object>(props: SectionListProps<ItemT, SectionT> & ScrollBehavior & RefAttributes<SectionList<ItemT, SectionT>>) => ReactElement;
