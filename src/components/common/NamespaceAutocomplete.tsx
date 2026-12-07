import { Autocomplete, TextField, TextFieldProps } from '@mui/material';
import { useEffect, useState } from 'react';
import { isValidNamespace, useNamespaces } from '../../hooks/useNamespaces';

export interface NamespaceAutocompleteProps {
  value: string;
  /** Called with a valid namespace name, or '' when the field is cleared */
  onChange: (namespace: string) => void;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  size?: 'small' | 'medium';
  helperText?: React.ReactNode;
  /** Show the field in error state (e.g. required and empty) */
  error?: boolean;
  /** Extra options to offer besides the listed / allowed namespaces */
  extraOptions?: string[];
  sx?: TextFieldProps['sx'];
  /** sx for the text field (e.g. the mandatory-field style) */
  textFieldSx?: TextFieldProps['sx'];
  placeholder?: string;
}

/**
 * Namespace picker that works for namespace-scoped users: offers the namespaces the user may
 * list plus Headlamp's "Allowed namespaces" setting, and always accepts a typed name
 * (validated as an RFC 1123 label). The value is committed on selection, Enter or blur.
 */
export default function NamespaceAutocomplete({
  value,
  onChange,
  label = 'Namespace',
  required,
  disabled,
  fullWidth = true,
  size,
  helperText,
  error,
  extraOptions = [],
  sx,
  textFieldSx,
  placeholder,
}: NamespaceAutocompleteProps) {
  const { namespaces } = useNamespaces([value, ...extraOptions]);
  const [input, setInput] = useState(value || '');

  useEffect(() => setInput(value || ''), [value]);

  const typed = input.trim();
  const invalid = typed !== '' && !isValidNamespace(typed);

  return (
    <Autocomplete
      freeSolo
      autoSelect
      fullWidth={fullWidth}
      size={size}
      disabled={disabled}
      options={namespaces}
      value={value || null}
      inputValue={input}
      onInputChange={(_e, v) => setInput(v)}
      onChange={(_e, v) => {
        const ns = (typeof v === 'string' ? v : '').trim();
        if (ns === '' || isValidNamespace(ns)) onChange(ns);
        // Parents that do not accept an empty namespace keep their value: show it again
        if (ns === '') setInput(value || '');
      }}
      sx={sx}
      renderInput={params => (
        <TextField
          {...params}
          label={label}
          required={required}
          placeholder={placeholder}
          error={invalid || error}
          helperText={
            invalid
              ? 'Invalid namespace: lowercase letters, digits and "-", max 63 characters'
              : helperText
          }
          sx={textFieldSx}
        />
      )}
    />
  );
}
