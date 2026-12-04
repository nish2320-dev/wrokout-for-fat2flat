import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, type StyleProp, type TextStyle } from 'react-native';

import { C } from '@/theme';

/** Numeric cell that tolerates an empty string while the user is retyping. */
export function NumField({
  value,
  onChange,
  accessibilityLabel,
  format = String,
  style,
}: {
  value: number;
  onChange: (n: number) => void;
  accessibilityLabel: string;
  format?: (n: number) => string;
  style?: StyleProp<TextStyle>;
}) {
  const [text, setText] = useState(format(value));

  // only resync when the value changed from outside (e.g. a unit switch), so
  // reformatting never rewrites what the user is in the middle of typing
  useEffect(() => {
    setText((t) => (parseFloat(t) === value ? t : format(value)));
  }, [value, format]);

  return (
    <TextInput
      value={text}
      onChangeText={(next) => {
        const cleaned = next.replace(/[^0-9.]/g, '');
        setText(cleaned);
        const n = parseFloat(cleaned);
        if (!Number.isNaN(n)) onChange(n);
      }}
      onBlur={() => {
        if (text === '' || Number.isNaN(parseFloat(text))) {
          setText(format(value));
        }
      }}
      keyboardType="decimal-pad"
      selectTextOnFocus
      accessibilityLabel={accessibilityLabel}
      style={[s.input, style]}
    />
  );
}

const s = StyleSheet.create({
  input: {
    flex: 1,
    // lets the box shrink to share the row (a text input otherwise keeps its natural width)
    minWidth: 0,
    height: 38,
    borderRadius: 10,
    backgroundColor: C.wash,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 10,
    fontSize: 15,
    fontWeight: '700',
    color: C.ink,
  },
});
