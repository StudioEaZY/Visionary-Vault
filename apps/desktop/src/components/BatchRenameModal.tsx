import React, { useMemo, useState } from 'react';
import { Pencil } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSegmented,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { vaultTransport } from '../transport';
import { StudioDialog } from './StudioDialog';

export interface BatchRenameItem {
  id: number;
  title: string;
  ext: string;
}

interface BatchRenameModalProps {
  open: boolean;
  items: BatchRenameItem[];
  onClose: () => void;
}

type RenameMode = 'template' | 'replace' | 'affix';

function splitBaseAndExt(title: string, ext: string): { base: string; suffixExt: string } {
  const cleanExt = ext.trim().replace(/^\./, '');
  if (!cleanExt) return { base: title, suffixExt: '' };
  const expected = `.${cleanExt.toLowerCase()}`;
  if (title.toLowerCase().endsWith(expected)) {
    return { base: title.slice(0, -expected.length), suffixExt: `.${cleanExt}` };
  }
  return { base: title, suffixExt: `.${cleanExt}` };
}

function sanitizeFilename(raw: string): string {
  return raw.replace(/[<>:"/\\|?*]+/g, '_').trim();
}

function formatDateToken(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const BatchRenameModal: React.FC<BatchRenameModalProps> = ({ open, items, onClose }) => {
  const addToast = useVaultStore((s) => s.addToast);
  const fetchWindow = useVaultStore((s) => s.fetchWindow);
  const notifyDocumentEdit = useVaultStore((s) => s.notifyDocumentEdit);

  const [mode, setMode] = useState<RenameMode>('template');
  const [template, setTemplate] = useState('{name}_{index:03}');
  const [startIndex, setStartIndex] = useState(1);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [busy, setBusy] = useState(false);

  const dateStr = useMemo(() => formatDateToken(), []);

  const previews = useMemo(() => {
    return items.map((item, i) => {
      const { base, suffixExt } = splitBaseAndExt(item.title, item.ext);
      const num = startIndex + i;
      let nextBase = base;
      if (mode === 'template') {
        nextBase = template
          .replace(/\{name\}/gi, base)
          .replace(/\{date\}/gi, dateStr)
          .replace(/\{index:(\d+)\}/gi, (_, pad) => String(num).padStart(Math.min(8, Math.max(1, Number(pad) || 1)), '0'))
          .replace(/\{index\}/gi, String(num));
      } else if (mode === 'replace') {
        if (findText.length > 0) {
          nextBase = base.split(findText).join(replaceText);
        }
      } else {
        nextBase = `${prefix}${base}${suffix}`;
      }
      const cleanBase = sanitizeFilename(nextBase);
      const valid = cleanBase.length > 0;
      const before = `${base}${suffixExt}`;
      const after = valid ? `${cleanBase}${suffixExt}` : before;
      const changed = valid && after !== before;
      return { id: item.id, before, after, valid, changed };
    });
  }, [items, mode, template, startIndex, findText, replaceText, prefix, suffix, dateStr]);

  const changedCount = previews.filter((p) => p.changed).length;

  const handleApply = async () => {
    if (busy || changedCount === 0) return;
    setBusy(true);
    let renamed = 0;
    let skipped = 0;
    try {
      for (const row of previews) {
        if (!row.valid || !row.changed) {
          skipped += 1;
          continue;
        }
        try {
          await vaultTransport.dispatch('entry.rename_on_disk', {
            entry_id: row.id,
            new_filename: row.after,
          });
          renamed += 1;
        } catch {
          // Ignore entries the renamer cannot handle (virtual-only, missing, locked, duplicate name).
          skipped += 1;
        }
      }
      if (renamed > 0) {
        notifyDocumentEdit();
        await fetchWindow(0, true);
      }
      addToast(
        skipped > 0
          ? `Batch rename complete: ${renamed} renamed, ${skipped} skipped (unsupported or unchanged)`
          : `Renamed ${renamed} asset(s)`,
        renamed > 0 ? 'success' : 'info',
      );
      onClose();
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      title={`Batch Rename (${items.length} assets)`}
      subtitle="Unsupported, missing, virtual-only, or locked files are safely skipped with a summary toast."
      width="min(680px, 94vw)"
      maxHeight="82dvh"
      footer={
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 10 }}>
          <PraxisBadge label={`${changedCount} will change`} variant={changedCount > 0 ? 'info' : 'neutral'} />
          <div style={{ display: 'flex', gap: 8 }}>
            <PraxisButton label="Cancel" variant="ghost" isDisabled={busy} onClick={onClose} />
            <PraxisButton
              label={busy ? 'Renaming...' : `Rename ${changedCount} Asset(s)`}
              variant="primary"
              icon={<Pencil size={13} />}
              isDisabled={busy || changedCount === 0}
              onClick={() => void handleApply()}
            />
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <PraxisSegmented<RenameMode>
          ariaLabel="Batch rename mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'template', label: 'Template' },
            { value: 'replace', label: 'Find & Replace' },
            { value: 'affix', label: 'Prefix / Suffix' },
          ]}
        />

        {mode === 'template' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <PraxisText size="xs" color="secondary">
                Tokens: {'{name}'}, {'{index}'}, {'{index:03}'}, {'{date}'}
              </PraxisText>
              <PraxisTextInput
                value={template}
                onChange={setTemplate}
                placeholder="{name}_{index:03}"
                ariaLabel="Rename template"
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <PraxisText size="xs" color="secondary">Start #</PraxisText>
              <PraxisTextInput
                value={String(startIndex)}
                onChange={(v) => setStartIndex(Math.max(0, Number.parseInt(v, 10) || 0))}
                placeholder="1"
                ariaLabel="Start index"
              />
            </div>
          </div>
        )}

        {mode === 'replace' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <PraxisTextInput
              value={findText}
              onChange={setFindText}
              placeholder="Find text..."
              ariaLabel="Find text"
            />
            <PraxisTextInput
              value={replaceText}
              onChange={setReplaceText}
              placeholder="Replace with..."
              ariaLabel="Replace text"
            />
          </div>
        )}

        {mode === 'affix' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <PraxisTextInput
              value={prefix}
              onChange={setPrefix}
              placeholder="Prefix..."
              ariaLabel="Prefix"
            />
            <PraxisTextInput
              value={suffix}
              onChange={setSuffix}
              placeholder="Suffix..."
              ariaLabel="Suffix"
            />
          </div>
        )}

        <div
          style={{
            borderRadius: 10,
            border: `1px solid ${praxisVars.borderSubtle}`,
            backgroundColor: praxisVars.surfaceInset,
            padding: '8px 10px',
            maxHeight: 260,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          {previews.slice(0, 60).map((row) => (
            <div
              key={row.id}
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 22px 1fr',
                alignItems: 'center',
                gap: 6,
                fontSize: 11.5,
                opacity: row.changed ? 1 : 0.6,
              }}
            >
              <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                {row.before}
              </PraxisText>
              <span style={{ textAlign: 'center', color: praxisVars.textMuted }}>-&gt;</span>
              <PraxisText type="code" size="xs" maxLines={1}>
                {row.valid ? row.after : '(skipped: invalid)'}
              </PraxisText>
            </div>
          ))}
          {previews.length > 60 && (
            <PraxisText size="xs" color="secondary">
              ...and {previews.length - 60} more selected asset(s)
            </PraxisText>
          )}
        </div>
      </div>
    </StudioDialog>
  );
};
