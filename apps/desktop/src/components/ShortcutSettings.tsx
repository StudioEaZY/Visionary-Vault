import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import {
  PraxisButton,
  PraxisSegmented,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useAppPreferences } from '../store/preferencesStore';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import {
  DEFAULT_SHORTCUTS,
  eventToBinding,
  formatShortcut,
  SHORTCUT_COMMANDS,
  type ShortcutCommand,
  type ShortcutCommandId,
  type ShortcutGroup,
} from '../keyboard/shortcuts';

type ShortcutScope = 'all' | 'app' | 'canvas';

const GROUP_ORDER: ShortcutGroup[] = ['General', 'View', 'Edit', 'Tools', 'Canvas'];

export const ShortcutSettings: React.FC = () => {
  const shortcuts = useAppPreferences((state) => state.preferences.shortcuts);
  const labsCanvasMode = useAppPreferences((state) => state.preferences.labsCanvasMode);
  const updatePreferences = useAppPreferences((state) => state.update);
  const addToast = useVaultStore((state) => state.addToast);
  const [recording, setRecording] = useState<ShortcutCommandId | null>(null);
  const [scope, setScope] = useState<ShortcutScope>('all');
  const [query, setQuery] = useState('');

  const effectiveScope: ShortcutScope = !labsCanvasMode && scope === 'canvas' ? 'app' : scope;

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
      const targetCmd = SHORTCUT_COMMANDS.find((c) => c.id === recording);
      for (const command of SHORTCUT_COMMANDS) {
        if (command.id === recording) continue;
        // Allow Canvas shortcuts to share non-global keys with App shortcuts unless same scope.
        const sameScope = (command.group === 'Canvas') === (targetCmd?.group === 'Canvas');
        if (sameScope && next[command.id] === binding) {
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

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<ShortcutGroup, ShortcutCommand[]>();
    for (const cmd of SHORTCUT_COMMANDS) {
      if (cmd.group === 'Canvas' && !labsCanvasMode) continue;
      if (effectiveScope === 'app' && cmd.group === 'Canvas') continue;
      if (effectiveScope === 'canvas' && cmd.group !== 'Canvas') continue;
      if (q) {
        const binding = shortcuts[cmd.id] ?? cmd.defaultBinding;
        const hay = `${cmd.label} ${cmd.group} ${binding} ${formatShortcut(binding)}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const list = map.get(cmd.group) ?? [];
      list.push(cmd);
      map.set(cmd.group, list);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((group) => ({
      group,
      items: map.get(group) ?? [],
    }));
  }, [effectiveScope, labsCanvasMode, query, shortcuts]);

  const resetCurrentScope = () => {
    if (effectiveScope === 'all') {
      updatePreferences({ shortcuts: { ...DEFAULT_SHORTCUTS } });
      addToast('All shortcuts reset to defaults', 'info');
      return;
    }
    const next = { ...shortcuts };
    for (const cmd of SHORTCUT_COMMANDS) {
      const isCanvas = cmd.group === 'Canvas';
      if ((effectiveScope === 'canvas' && isCanvas) || (effectiveScope === 'app' && !isCanvas)) {
        next[cmd.id] = cmd.defaultBinding;
      }
    }
    updatePreferences({ shortcuts: next });
    addToast(
      effectiveScope === 'canvas' ? 'Canvas shortcuts reset' : 'Vault & App shortcuts reset',
      'info',
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div {...sharedStyles.rowBetween} style={{ flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <PraxisText size="sm" weight="semibold">
            Keyboard Shortcuts
          </PraxisText>
          <PraxisText size="xs" color="secondary">
            Click Rebind, then press keys. Esc cancels. Conflicts are scoped separately for Vault &amp; App vs Canvas Mode.
          </PraxisText>
        </div>
        <PraxisButton
          label={effectiveScope === 'all' ? 'Reset All' : 'Reset Tab'}
          variant="ghost"
          icon={<RotateCcw size={12} />}
          onClick={resetCurrentScope}
        />
      </div>

      <div {...sharedStyles.rowBetween} style={{ gap: 10, flexWrap: 'wrap' }}>
        <PraxisSegmented<ShortcutScope>
          ariaLabel="Shortcut scope"
          value={effectiveScope}
          onChange={setScope}
          options={
            labsCanvasMode
              ? [
                  { value: 'all', label: 'All' },
                  { value: 'app', label: 'Vault & App' },
                  { value: 'canvas', label: 'Canvas Mode' },
                ]
              : [
                  { value: 'all', label: 'All' },
                  { value: 'app', label: 'Vault & App' },
                ]
          }
        />
        <div style={{ minWidth: 200, flex: '0 1 240px' }}>
          <PraxisTextInput
            value={query}
            onChange={setQuery}
            placeholder="Filter commands or keys..."
            ariaLabel="Filter shortcuts"
            leadingIcon={<Search size={13} />}
            clearable
          />
        </div>
      </div>

      {filteredGroups.length === 0 ? (
        <div
          style={{
            padding: '22px 16px',
            borderRadius: 10,
            border: `1px solid ${praxisVars.borderSubtle}`,
            backgroundColor: 'rgba(255,255,255,0.02)',
            textAlign: 'center',
          }}
        >
          <PraxisText size="xs" color="secondary">
            No shortcuts match your filter.
          </PraxisText>
        </div>
      ) : (
        filteredGroups.map(({ group, items }) => (
          <div
            key={group}
            style={{
              borderRadius: 10,
              border: `1px solid ${praxisVars.borderSubtle}`,
              backgroundColor: 'rgba(255,255,255,0.02)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '7px 12px',
                borderBottom: `1px solid ${praxisVars.borderSubtle}`,
                backgroundColor: 'rgba(255,255,255,0.03)',
              }}
            >
              <PraxisText size="xs" weight="semibold">
                {group === 'Canvas' ? 'Canvas Mode' : group}
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                {items.length}
              </PraxisText>
            </div>
            {items.map((command, idx) => {
              const binding = shortcuts[command.id] ?? command.defaultBinding;
              const isModified = binding !== command.defaultBinding;
              const isRecording = recording === command.id;
              return (
                <div
                  key={command.id}
                  {...sharedStyles.rowBetween}
                  style={{
                    padding: '7px 12px',
                    gap: 8,
                    borderBottom:
                      idx < items.length - 1 ? `1px solid ${praxisVars.borderSubtle}` : 'none',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <PraxisText size="xs" weight="medium">
                      {command.label}
                    </PraxisText>
                    {command.allowInInput && (
                      <PraxisText size="xs" color="secondary">
                        Works in text fields
                      </PraxisText>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <kbd
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        minHeight: 22,
                        padding: '0 8px',
                        borderRadius: 6,
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        fontSize: 11,
                        fontWeight: 600,
                        border: isRecording
                          ? `1px solid ${praxisVars.accentPrimary}`
                          : `1px solid ${praxisVars.borderStrong}`,
                        backgroundColor: isRecording
                          ? 'rgba(71,158,245,0.18)'
                          : binding
                            ? 'rgba(255,255,255,0.06)'
                            : 'rgba(245,158,11,0.12)',
                        color: isRecording
                          ? '#7cc4fa'
                          : binding
                            ? praxisVars.textPrimary
                            : '#fbbf24',
                      }}
                    >
                      {isRecording ? 'Press keys...' : binding ? formatShortcut(binding) : 'Unbound'}
                    </kbd>
                    {isRecording ? (
                      <PraxisButton label="Cancel" variant="ghost" onClick={() => setRecording(null)} />
                    ) : (
                      <PraxisButton
                        label="Rebind"
                        variant="secondary"
                        onClick={() => setRecording(command.id)}
                      />
                    )}
                    {!isRecording && isModified && (
                      <PraxisButton
                        label="Reset"
                        variant="ghost"
                        onClick={() =>
                          updatePreferences({
                            shortcuts: { ...shortcuts, [command.id]: command.defaultBinding },
                          })
                        }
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
        ))
      )}
    </div>
  );
};
