import React, { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
} from 'react-native';

type Props = {
  text: string;
  maxLines: number;
  textStyle: StyleProp<TextStyle>;
  moreStyle: StyleProp<TextStyle>;
  onMore: () => void;
  leadingText?: string;
  leadingStyle?: StyleProp<TextStyle>;
  onLeadingPress?: () => void;
  inlineExpandLimit?: number;
};

const moreLabel = '…\u00a0more';

function InlineMore({
  text,
  leadingText,
  leadingStyle,
  onLeadingPress,
  textStyle,
  moreStyle,
  maxLines,
  onMore,
}: Props) {
  const characters = Array.from(text);
  // Measure the suffix with the caption so native wrapping sets where it fits.
  const [range, setRange] = useState({ low: -1, high: characters.length + 1 });
  const done = range.high - range.low <= 1;
  const candidate = done
    ? Math.max(0, range.low)
    : Math.floor((range.low + range.high) / 2);
  const caption = characters.slice(0, candidate).join('').trimEnd();
  return (
    <>
      {!done && (
        <Text
          key={candidate}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={[textStyle, styles.measure]}
          onTextLayout={event => {
            const fits = event.nativeEvent.lines.length <= maxLines;
            setRange(current =>
              current !== range
                ? current
                : fits
                ? { ...current, low: candidate }
                : { ...current, high: candidate },
            );
          }}
        >
          {leadingText ? (
            <Text style={leadingStyle}>{leadingText + ' '}</Text>
          ) : null}
          {caption}
          <Text style={moreStyle}>{moreLabel}</Text>
        </Text>
      )}
      <Text
        style={textStyle}
        numberOfLines={done ? undefined : maxLines}
        ellipsizeMode="tail"
      >
        {leadingText ? (
          <Text
            style={leadingStyle}
            onPress={onLeadingPress}
            accessibilityRole={onLeadingPress ? 'link' : undefined}
          >
            {leadingText + ' '}
          </Text>
        ) : null}
        {done ? caption : text}
        {done ? (
          <Text
            style={moreStyle}
            accessibilityRole="button"
            accessibilityLabel="Show full caption"
            onPress={onMore}
          >
            {moreLabel}
          </Text>
        ) : null}
      </Text>
    </>
  );
}

/** Use native line wrapping so the affordance follows the viewport and font size. */
export function CaptionPreview({
  text,
  maxLines,
  textStyle,
  moreStyle,
  onMore,
  leadingText,
  leadingStyle,
  onLeadingPress,
  inlineExpandLimit,
}: Props) {
  const [measurement, setMeasurement] = useState<{
    text: string;
    leadingText?: string;
    lineCount: number;
    previewLength: number;
  }>();
  const [expandedText, setExpandedText] = useState<string>();
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  if (!text.trim()) return null;

  const measured =
    measurement?.text === text && measurement.leadingText === leadingText
      ? measurement
      : undefined;
  const overflows = measured && measured.lineCount > maxLines;
  const inline = inlineExpandLimit !== undefined;
  const expanded = inline && expandedText === text;
  const caption = (onPress?: () => void) => (
    <>
      {leadingText ? (
        <Text
          style={leadingStyle}
          onPress={onPress}
          accessibilityRole={onPress ? 'link' : undefined}
        >
          {leadingText + ' '}
        </Text>
      ) : null}
      {text}
    </>
  );

  return (
    <View
      onLayout={
        inline ? event => setWidth(event.nativeEvent.layout.width) : undefined
      }
    >
      {/* Measure at the full width. Measuring the truncated row would make its
          result depend on whether the trailing button is already showing. */}
      <Text
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={[textStyle, styles.measure]}
        onTextLayout={event => {
          const lineCount = event.nativeEvent.lines.length;
          const previewLength = inline
            ? event.nativeEvent.lines
                .slice(0, maxLines)
                .reduce((length, line) => length + (line.text?.length ?? 0), 0)
            : 0;
          setMeasurement(previous =>
            previous?.text === text &&
            previous.leadingText === leadingText &&
            previous.lineCount === lineCount &&
            previous.previewLength === previewLength
              ? previous
              : { text, leadingText, lineCount, previewLength },
          );
        }}
      >
        {caption()}
      </Text>

      {inline ? (
        overflows && !expanded ? (
          <InlineMore
            key={JSON.stringify([
              text,
              leadingText,
              width,
              fontScale,
              maxLines,
              measured.previewLength,
            ])}
            text={
              measured.previewLength > (leadingText?.length ?? 0) + 1
                ? text.slice(
                    0,
                    measured.previewLength -
                      (leadingText ? leadingText.length + 1 : 0),
                  )
                : text
            }
            leadingText={leadingText}
            leadingStyle={leadingStyle}
            onLeadingPress={onLeadingPress}
            textStyle={textStyle}
            moreStyle={moreStyle}
            maxLines={maxLines}
            onMore={() => {
              if (measured.lineCount > inlineExpandLimit) onMore();
              else setExpandedText(text);
            }}
          />
        ) : (
          <Text
            style={textStyle}
            numberOfLines={expanded ? undefined : maxLines}
          >
            {caption(onLeadingPress)}
          </Text>
        )
      ) : (
        <View style={styles.row}>
          <Text
            style={[textStyle, styles.body]}
            numberOfLines={maxLines}
            ellipsizeMode="tail"
          >
            {caption(onLeadingPress)}
          </Text>
          {overflows ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Show full caption and comments"
              onPress={onMore}
              hitSlop={4}
              style={styles.more}
            >
              <Text style={[textStyle, moreStyle]}>More</Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  measure: { position: 'absolute', start: 0, end: 0, top: 0, opacity: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  body: { flex: 1, minWidth: 0 },
  more: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
});
