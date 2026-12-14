import React, { useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Terminal } from 'lucide-react';
import { globalCommandRegistry } from '@awe/core';
import {
  PraxisAdaptiveDialog,
  PraxisBadge,
  PraxisButton,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';

const styles = stylex.create({
  wrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    maxHeight: '65vh',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    maxHeight: '340px',
    overflowY: 'auto',
  },
  itemBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    width: '100%',
    padding: '7px 10px',
    flexShrink: 0,
    borderRadius: praxisVars.radiusInner,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textPrimary,
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': {
      borderColor: praxisVars.borderStrong,
      backgroundColor: praxisVars.surfaceElevated,
    },
  },
  metaCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    minWidth: 0,
  },
  paramsCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
});

interface QuickCommand {
  id: string;
  label: string;
  desc: string;
  run: () => void;
}

export const CommandPaletteModal: React.FC = () => {
  const open = useVaultStore((s) => s.commandPaletteOpen);
  const setOpen = useVaultStore((s) => s.setCommandPaletteOpen);
  const ops = useVaultStore((s) => s.ops);
  const runDotOp = useVaultStore((s) => s.runDotOp);
  const addToast = useVaultStore((s) => s.addToast);

  const [query, setQuery] = useState('');
  const [selectedOp, setSelectedOp] = useState<string | null>(null);
  const [paramsJson, setParamsJson] = useState('{}');

  const quickCommands = useMemo<QuickCommand[]>(
    () => [
      {
        id: 'vvault.vault.manage',
        label: 'Vault: Open / Create / Manage Roots',
        desc: 'Configure multi-root directories and backup database',
        run: () => globalCommandRegistry.execute('vvault.vault.manage'),
      },
      {
        id: 'vvault.root.scan',
        label: 'Roots: Scan All Folders',
        desc: 'Parallel incremental scan with BLAKE3 relinking',
        run: () => globalCommandRegistry.execute('vvault.root.scan'),
      },
      {
        id: 'vvault.filter.toggle',
        label: 'Gallery: Toggle Filter Bar',
        desc: 'Show or hide Color, Tags, Shape, Type, Dimensions filters',
        run: () => globalCommandRegistry.execute('vvault.filter.toggle'),
      },
      {
        id: 'vvault.history.undo',
        label: 'History: Undo Last Action',
        desc: 'Undo reversible metadata, tag, folder, or rename action',
        run: () => globalCommandRegistry.execute('vvault.history.undo'),
      },
      {
        id: 'vvault.history.redo',
        label: 'History: Redo Last Undone Action',
        desc: 'Redo last undone action',
        run: () => globalCommandRegistry.execute('vvault.history.redo'),
      },
      {
        id: 'vvault.view.grid',
        label: 'Layout: Grid Mode',
        desc: 'Switch gallery to uniform virtualized grid',
        run: () => useVaultStore.getState().setDisplayMode('grid'),
      },
      {
        id: 'vvault.view.waterfall',
        label: 'Layout: Waterfall (Masonry) Mode',
        desc: 'Preserve natural aspect ratios across virtualized lanes',
        run: () => useVaultStore.getState().setDisplayMode('waterfall'),
      },
      {
        id: 'vvault.view.river',
        label: 'Layout: River Mode',
        desc: 'Row-justified landscape and portrait flow with zero thumbnail cropping',
        run: () => useVaultStore.getState().setDisplayMode('river'),
      },
      {
        id: 'vvault.view.justified',
        label: 'Layout: Justified Mode',
        desc: 'Clean equal-height justified photo strips',
        run: () => useVaultStore.getState().setDisplayMode('justified'),
      },
      {
        id: 'vvault.view.list',
        label: 'Layout: List Mode',
        desc: 'Compact scannable tabular rows',
        run: () => useVaultStore.getState().setDisplayMode('list'),
      },
    ],
    [],
  );

  const filteredQuick = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return quickCommands;
    return quickCommands.filter(
      (c) => c.label.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q),
    );
  }, [query, quickCommands]);

  const filteredOps = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ops.slice(0, 12);
    return ops
      .filter((o) => o.op.toLowerCase().includes(q) || o.description.toLowerCase().includes(q))
      .slice(0, 16);
  }, [ops, query]);

  const handleExecOp = async () => {
    if (!selectedOp) return;
    try {
      const parsed = paramsJson.trim() ? (JSON.parse(paramsJson) as Record<string, unknown>) : {};
      const out = await runDotOp(selectedOp, parsed);
      addToast(`Ran ${selectedOp}`, 'success');
      console.info('[vvault cmd result]', selectedOp, out);
      setSelectedOp(null);
      setOpen(false);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  return (
    <PraxisAdaptiveDialog
      isOpen={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) setSelectedOp(null);
      }}
      title="Command Palette & Headless Ops (Ctrl+K)"
    >
      <div {...stylex.props(styles.wrap)}>
        <PraxisTextInput
          value={query}
          onChange={setQuery}
          placeholder="Search UI commands or any of 82 dot-notation ops..."
          leadingIcon={<Terminal size={14} />}
          ariaLabel="Filter commands"
        />

        {selectedOp ? (
          <PraxisSurface variant="inset" padding="sm" noise={false}>
            <div {...stylex.props(styles.paramsCol)}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <PraxisText type="code" size="sm" weight="semibold">
                  {selectedOp}
                </PraxisText>
                <PraxisButton label="Back" variant="ghost" onClick={() => setSelectedOp(null)} />
              </div>
              <PraxisTextInput
                value={paramsJson}
                onChange={setParamsJson}
                onEnter={() => void handleExecOp()}
                placeholder='JSON params, e.g. {"text": "hero"}'
                ariaLabel="Operation JSON parameters"
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <PraxisButton label="Execute Op" variant="primary" onClick={() => void handleExecOp()} />
              </div>
            </div>
          </PraxisSurface>
        ) : (
          <div {...stylex.props(styles.list)}>
            {filteredQuick.map((cmd) => (
              <button
                key={cmd.id}
                type="button"
                {...stylex.props(styles.itemBtn)}
                onClick={() => {
                  cmd.run();
                  setOpen(false);
                }}
              >
                <div {...stylex.props(styles.metaCol)}>
                  <PraxisText type="code" size="sm" weight="semibold">
                    {cmd.label}
                  </PraxisText>
                  <PraxisText type="supporting" size="xs">
                    {cmd.desc}
                  </PraxisText>
                </div>
                <PraxisBadge label="Command" variant="info" />
              </button>
            ))}

            {filteredOps.map((spec) => (
              <button
                key={spec.op}
                type="button"
                {...stylex.props(styles.itemBtn)}
                onClick={() => {
                  setSelectedOp(spec.op);
                  setParamsJson('{}');
                }}
              >
                <div {...stylex.props(styles.metaCol)}>
                  <PraxisText type="code" size="sm" weight="semibold">
                    {spec.op}
                  </PraxisText>
                  <PraxisText type="supporting" size="xs">
                    {spec.description}
                  </PraxisText>
                </div>
                <PraxisBadge
                  label={spec.kind === 'message' ? 'Mutation' : 'Query'}
                  variant={spec.kind === 'message' ? 'warning' : 'neutral'}
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </PraxisAdaptiveDialog>
  );
};
