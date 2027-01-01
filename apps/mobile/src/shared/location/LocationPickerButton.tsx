import React, { useState } from 'react';
import { Button } from '@/shared/components/Button';
import { LocationPicker, type LocationPickerProps } from './LocationPicker';
import type { LocationSelection } from './locationData';
import { locationLabel, restoreLocationLabel } from './locationLabel';

type Props = Pick<LocationPickerProps, 'title' | 'viewer' | 'canSelect' | 'onSelect'> & {
  label: string;
  current?: LocationSelection | null;
  currentLabel?: string;
  disabled?: boolean;
};

/** Selects an area for the calling form's own draft. Exact address inputs stay in that form. */
export function LocationPickerButton({
  label, title, viewer, current, currentLabel, disabled, canSelect, onSelect,
}: Props) {
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<LocationSelection | null>(null);
  const remembered = recent && currentLabel === locationLabel(recent) ? recent : null;
  return (
    <>
      <Button title={label} icon="location" variant="secondary" disabled={disabled} onPress={() => setOpen(true)} />
      {open ? (
        <LocationPicker
          title={title}
          viewer={viewer}
          current={current ?? remembered ?? restoreLocationLabel(currentLabel)}
          allowBroaderArea
          canSelect={canSelect}
          onClose={() => setOpen(false)}
          onSelect={selection => {
            setRecent(selection);
            setOpen(false);
            onSelect(selection);
          }}
        />
      ) : null}
    </>
  );
}
