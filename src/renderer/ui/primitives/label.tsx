import { Label as LabelPrimitive } from 'radix-ui';

/**
 * A control's label, on Radix Label: a native `<label>` (a click on it
 * focuses or toggles its control, by `htmlFor` or by wrapping it) that keeps
 * a double click from selecting its text. Unstyled: the row it names sets the
 * type role (`Field`, `SettingRow`, `CheckboxField`).
 */
export const Label = LabelPrimitive.Root;
