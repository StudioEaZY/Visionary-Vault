import React, { useEffect, useState } from 'react';
import { PraxisBadge, PraxisButton, PraxisText } from '@praxis/core';
import { useAppPreferences } from '../store/preferencesStore';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import {
  DEFAULT_SHORTCUTS,
  eventToBinding,
  formatShortcut,
  SHORTCUT_COMMANDS,
  type ShortcutCommandId,
} from '../keyboard/shortcuts';

export const ShortcutSettings: React.FC = () => {
  const shortcuts = useAppPreferences((state) => state.preferences.shortcuts);
  const updatePreferences = useAppPreferences((state) => state.update);
  const addToast = useVaultStore((state) => state.addToast);
  const [recording, setRecording] = useState<ShortcutCommandId | null>(null);

  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        return;
      }
      const binding = eventToBinding(event);
      if (!binding) return;
      const next = { ...shortcuts };
      const conflicts: string[] = [];
      for (const command of SHORTCUT_COMMANDS) {
        if (command.id !== recording && next[command.id] === binding) {
          next[command.id] = '';
          conflicts.push(command.label);
        }
      }
      next[recording] = binding;
      updatePreferences({ shortcuts: next });
      setRecording(null);
      if (conflicts.length > 0) {
        addToast(`Shortcut moved; cleared ${conflicts.join(', ')}`, 'info');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, shortcuts, updatePreferences, addToast]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div {...sharedStyles.rowBetween}>
        <PraxisText size="xs" weight="semibold">
          Keyboard Shortcuts
        </PraxisText>
        <PraxisButton
          label="Reset Shortcuts"
          variant="ghost"
          onClick={() => updatePreferences({ shortcuts: { ...DEFAULT_SHORTCUTS } })}
        />
      </div>
      <PraxisText size="xs" color="secondary">
        Click Rebind, then press the new combination. Esc cancels. Assigning a combination clears
        any conflicting command.
      </PraxisText>
      {SHORTCUT_COMMANDS.map((command) => {
        const binding = shortcuts[command.id] ?? command.defaultBinding;
        const isRecording = recording === command.id;
        return (
          <div
            key={command.id}
            {...sharedStyles.rowBetween}
            style={{
              paddingBlock: 5,
              borderBottomWidth: 1,
              borderBottomStyle: 'solid',
              borderBottomColor: 'rgba(255,255,255,0.06)',
            }}
          >
            <div>
              <PraxisText size="xs" weight="semibold">
                {command.label}
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                {command.group}
                {command.allowInInput ? ' · works in text fields' : ''}
              </PraxisText>
            </div>
            <div {...sharedStyles.rowCompact}>
              <PraxisBadge
                label={isRecording ? 'Press keys…' : formatShortcut(binding)}
                variant={isRecording ? 'info' : binding ? 'neutral' : 'warning'}
              />
              {isRecording ? (
                <PraxisButton label="Cancel" variant="ghost" onClick={() => setRecording(null)} />
              ) : (
                <PraxisButton
                  label="Rebind"
                  variant="secondary"
                  onClick={() => setRecording(command.id)}
                />
              )}
              {!isRecording && binding && (
                <PraxisButton
                  label="Clear"
                  variant="ghost"
                  onClick={() =>
                    updatePreferences({
                      shortcuts: { ...shortcuts, [command.id]: '' },
                    })
                  }
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
