# Select

Use `Select` for a fixed set of choices, such as mobile section navigation.
It renders a button and a styled listbox: no text input, search, keyboard on
touch devices, or draft value. Use `ComboBox` when users need to type or search.

```tsx
import { Select } from 'portal-mojo/ui';

<Select aria-label="Kiosk section" value={section}
  options={[{ value: 'overview', label: 'Overview' }, { value: 'screens', label: 'Screens' }]}
  onChange={value => setSection(String(value))} />
```

`value` is controlled (`string | number | null`). `options` accepts strings or
`ComboOption` objects (`value`, `label`, optional `description`, `disabled`).
`onChange(value, option)` commits an enabled choice and preserves its original
value type. A missing value displays `placeholder` (default “Select…”); unknown
values display their value and warn. `disabled` closes and locks the picker.
Supports `id`, `className`, `autoFocus`, `title`, `aria-label`, `aria-labelledby`,
`aria-describedby` and `aria-invalid`. Associate a visible label with `id` or
provide an accessible name.

Enter/Space opens or selects; arrows move between enabled options; Home/End
move to either end. Escape, Tab and clicking outside close without committing.
Focus stays on the button. The button never submits a containing form. The
shared `Popover` handles positioning, viewport boundaries and dialog stacking.
The trigger and option rows have a minimum 44px height. Import the normal
`portal-mojo/styles.css`; all colors come from the host theme tokens.
