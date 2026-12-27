import React, { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSelect,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { StudioDialog } from './StudioDialog';
import { useVaultStore } from '../store/vaultStore';
import { vaultTransport, type CustomFieldType } from '../transport';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    fontFamily: praxisVars.fontUi,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  card: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '8px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
  },
  warn: {
    padding: '8px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(245, 158, 11, 0.35)',
    backgroundColor: 'rgba(245, 158, 11, 0.08)',
    color: praxisVars.textSecondary,
    fontSize: '11.5px',
    lineHeight: 1.45,
  },
});

export const RatingGlyph: React.FC<{ filled: boolean; size?: number }> = ({ filled, size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block' }}>
    <path
      d="M12 2.6l2.85 5.77 6.37.93-4.61 4.49 1.09 6.35L12 17.14l-5.7 3 1.09-6.35-4.61-4.49 6.37-.93L12 2.6z"
      fill={filled ? '#f59e0b' : 'transparent'}
      stroke={filled ? '#f59e0b' : 'currentColor'}
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
  </svg>
);

export const FieldsManagerModal: React.FC<{
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}> = ({ isOpen, onOpenChange }) => {
  const fieldDefs = useVaultStore((s) => s.fieldDefs);
  const defineField = useVaultStore((s) => s.defineField);
  const refreshSidebarSlice = useVaultStore((s) => s.refreshSidebarSlice);
  const addToast = useVaultStore((s) => s.addToast);

  const [label, setLabel] = useState('');
  const [key, setKey] = useState('');
  const [fieldType, setFieldType] = useState<CustomFieldType>('text');
  const [optionsText, setOptionsText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const handleAdd = async () => {
    const cleanLabel = label.trim();
    const cleanKey = (key.trim() || cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_')).replace(
      /^_+|_+$/g,
      '',
    );
    if (!cleanLabel || !cleanKey) return;
    setBusy(true);
    try {
      const options =
        fieldType === 'dropdown'
          ? optionsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      await defineField({
        key: cleanKey,
        label: cleanLabel,
        field_type: fieldType,
        options,
      });
      setLabel('');
      setKey('');
      setOptionsText('');
      addToast(`Added global field "${cleanLabel}"`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleGlobalDelete = async (fieldId: number) => {
    setBusy(true);
    try {
      await vaultTransport.dispatch('field.delete', { field_id: fieldId });
      await refreshSidebarSlice('fields');
      setConfirmDeleteId(null);
      addToast('Deleted global custom field definition', 'info');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Custom Fields Manager"
      subtitle="Define vault-wide searchable properties, dropdowns, dates, URLs, and 1-5 ratings."
      width="min(580px, 94vw)"
      footer={<PraxisButton label="Done" variant="primary" onClick={() => onOpenChange(false)} />}
    >
      <div {...stylex.props(styles.root)}>
        <div {...stylex.props(styles.warn)}>
          Fields are defined globally across this vault. Deleting a field definition removes all its
          saved values on every asset. To hide a value on just one asset, clear it in the Inspector.
        </div>

        <div {...stylex.props(styles.row)}>
          <div style={{ flex: 1, minWidth: 140 }}>
            <PraxisTextInput
              value={label}
              onChange={(v) => {
                setLabel(v);
                if (!key) setKey(v.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
              }}
              placeholder="Field label (e.g. Rating, Client)"
              ariaLabel="Field label"
            />
          </div>
          <div style={{ width: 130 }}>
            <PraxisTextInput
              value={key}
              onChange={setKey}
              placeholder="field_key"
              ariaLabel="Field key"
            />
          </div>
          <PraxisSelect
            size="sm"
            ariaLabel="Field type"
            value={fieldType}
            onChange={(v) => setFieldType(v as CustomFieldType)}
            options={[
              { value: 'text', label: 'Text' },
              { value: 'multiline', label: 'Multiline' },
              { value: 'rating', label: 'Rating (1-5)' },
              { value: 'dropdown', label: 'Dropdown' },
              { value: 'number', label: 'Number' },
              { value: 'date', label: 'Date' },
              { value: 'url', label: 'URL' },
              { value: 'boolean', label: 'Boolean' },
            ]}
          />
          <PraxisButton
            label="Add"
            variant="primary"
            icon={<Plus size={12} />}
            isDisabled={busy || !label.trim()}
            onClick={() => void handleAdd()}
          />
        </div>

        {fieldType === 'dropdown' && (
          <PraxisTextInput
            value={optionsText}
            onChange={setOptionsText}
            placeholder="Dropdown options (comma separated, e.g. Draft, Review, Approved)"
            ariaLabel="Dropdown options"
          />
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 300, overflowY: 'auto' }}>
          {fieldDefs.length === 0 ? (
            <PraxisText size="xs" color="secondary">
              No custom fields defined yet. Add a field above to organize and filter assets.
            </PraxisText>
          ) : (
            fieldDefs.map((def) => (
              <div key={def.id} {...stylex.props(styles.card)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <SlidersHorizontal size={13} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <PraxisText size="xs" weight="semibold">
                        {def.label}
                      </PraxisText>
                      <PraxisBadge label={def.field_type} variant="info" />
                      {def.field_type === 'rating' && (
                        <span style={{ display: 'inline-flex', gap: 1, color: '#f59e0b' }}>
                          <RatingGlyph filled size={11} />
                          <RatingGlyph filled size={11} />
                          <RatingGlyph filled size={11} />
                        </span>
                      )}
                    </div>
                    <PraxisText type="code" size="xs" color="secondary">
                      field:{def.key}
                      {def.options.length > 0 ? ` · [${def.options.join(', ')}]` : ''}
                    </PraxisText>
                  </div>
                </div>
                {confirmDeleteId === def.id ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <PraxisButton
                      label="Delete Everywhere"
                      variant="primary"
                      isDisabled={busy}
                      onClick={() => void handleGlobalDelete(def.id)}
                    />
                    <PraxisButton
                      label="Cancel"
                      variant="ghost"
                      onClick={() => setConfirmDeleteId(null)}
                    />
                  </div>
                ) : (
                  <PraxisIconButton
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 size={13} />}
                    ariaLabel={`Delete global field ${def.label}`}
                    onClick={() => setConfirmDeleteId(def.id)}
                  />
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </StudioDialog>
  );
};
