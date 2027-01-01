import React, { useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Download, Eye, EyeOff, Pin, PinOff, Plus, SlidersHorizontal, Trash2, Upload } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useI18n } from '../i18n/i18nStore';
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

export function deriveFieldKey(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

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
  const { t } = useI18n();
  const fieldDefs = useVaultStore((s) => s.fieldDefs);
  const pinnedFieldIds = useVaultStore((s) => s.pinnedFieldIds);
  const togglePinField = useVaultStore((s) => s.togglePinField);
  const loadPinnedFieldIds = useVaultStore((s) => s.loadPinnedFieldIds);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const defineField = useVaultStore((s) => s.defineField);
  const setFieldVisibility = useVaultStore((s) => s.setFieldVisibility);
  const refreshSidebarSlice = useVaultStore((s) => s.refreshSidebarSlice);
  const addToast = useVaultStore((s) => s.addToast);

  const [label, setLabel] = useState('');
  const [fieldType, setFieldType] = useState<CustomFieldType>('text');
  const [scope, setScope] = useState<'global' | 'local'>('global');
  const [optionsText, setOptionsText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const derivedKey = deriveFieldKey(label);
  const filteredDefs = useMemo(() => {
    const q = label.trim().toLowerCase();
    if (!q) return fieldDefs;
    return fieldDefs.filter(
      (d) => d.label.toLowerCase().includes(q) || d.key.toLowerCase().includes(q),
    );
  }, [fieldDefs, label]);
  const exactExists = useMemo(() => {
    if (!derivedKey) return false;
    return fieldDefs.some(
      (d) => d.key.toLowerCase() === derivedKey || d.label.toLowerCase() === label.trim().toLowerCase(),
    );
  }, [fieldDefs, derivedKey, label]);

  const hiddenSet = useMemo(
    () => new Set(selectedDetail?.hidden_field_ids ?? []),
    [selectedDetail?.hidden_field_ids],
  );

  const handleAdd = async () => {
    const cleanLabel = label.trim();
    if (!cleanLabel || !derivedKey || exactExists) return;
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
        key: derivedKey,
        label: cleanLabel,
        field_type: fieldType,
        options,
        scope: selectedIds.length > 0 ? scope : 'global',
        entry_ids: selectedIds,
      });
      setLabel('');
      setOptionsText('');
      addToast(
        scope === 'local' && selectedIds.length > 0
          ? `Added local field "${cleanLabel}" to ${selectedIds.length} selected item(s)`
          : `Added global field "${cleanLabel}"`,
        'success',
      );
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

  const handleExportSchema = async () => {
    try {
      const schema = await vaultTransport.query<Record<string, unknown>>('field.export_schema');
      const blob = new Blob([JSON.stringify(schema, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'vvault-fields-schema.json';
      a.click();
      URL.revokeObjectURL(url);
      addToast('Exported custom fields schema JSON', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleImportSchema = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const raw = await file.text();
        const schemaJson = JSON.parse(raw) as Record<string, unknown>;
        const res = await vaultTransport.dispatch<{ created_count?: number; skipped_count?: number }>(
          'field.import_schema',
          { schema_json: schemaJson },
        );
        await refreshSidebarSlice('fields');
        await loadPinnedFieldIds();
        addToast(
          `Imported schema: ${res.payload.created_count ?? 0} created, ${res.payload.skipped_count ?? 0} skipped`,
          'success',
        );
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    };
    input.click();
  };

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={t('modals.fieldsManager.title')}
      subtitle="Search existing fields to toggle on your selection, pin them to the Filter Bar, or define a new field."
      width="min(620px, 94vw)"
      footer={
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <PraxisButton
              label="Export Schema"
              variant="ghost"
              icon={<Download size={12} />}
              onClick={() => void handleExportSchema()}
            />
            <PraxisButton
              label="Import Schema"
              variant="ghost"
              icon={<Upload size={12} />}
              onClick={handleImportSchema}
            />
          </div>
          <PraxisButton label={t('common.done')} variant="primary" onClick={() => onOpenChange(false)} />
        </div>
      }
    >
      <div {...stylex.props(styles.root)}>
        <div {...stylex.props(styles.warn)}>
          Fields are defined globally across this vault. Deleting a field definition removes all its
          saved values on every asset. To hide a Field on just one asset, use the eye in the
          Inspector.
        </div>

        <div {...stylex.props(styles.row)}>
          <div style={{ flex: 1, minWidth: 180 }}>
            <PraxisTextInput
              value={label}
              onChange={setLabel}
              placeholder="Search or create field label (e.g. Rating, Client)"
              ariaLabel="Search or create field label"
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
            label={exactExists ? 'Exists' : 'Add'}
            variant="primary"
            icon={<Plus size={12} />}
            isDisabled={busy || !label.trim() || !derivedKey || exactExists}
            onClick={() => void handleAdd()}
          />
        </div>

        {derivedKey && !exactExists && (
          <div {...stylex.props(styles.row)} style={{ justifyContent: 'space-between' }}>
            <PraxisText type="code" size="xs" color="secondary">
              auto key: field:{derivedKey}
            </PraxisText>
            {selectedIds.length > 0 && (
              <PraxisSegmented<'global' | 'local'>
                ariaLabel="New field visibility scope"
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'global', label: 'All Assets (Global)' },
                  { value: 'local', label: `Selected Only (${selectedIds.length})` },
                ]}
              />
            )}
          </div>
        )}

        {fieldType === 'dropdown' && !exactExists && label.trim() && (
          <PraxisTextInput
            value={optionsText}
            onChange={setOptionsText}
            placeholder="Dropdown options (comma separated, e.g. Draft, Review, Approved)"
            ariaLabel="Dropdown options"
          />
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 300, overflowY: 'auto' }}>
          {filteredDefs.length === 0 ? (
            <PraxisText size="xs" color="secondary">
              {fieldDefs.length === 0
                ? 'No custom fields defined yet. Enter a label above to create one.'
                : 'No existing fields match that label. Click Add to create it.'}
            </PraxisText>
          ) : (
            filteredDefs.map((def) => {
              const isHiddenHere =
                selectedDetail !== null
                  ? hiddenSet.has(def.id)
                  : Boolean(def.default_hidden);
              return (
                <div key={def.id} {...stylex.props(styles.card)}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <SlidersHorizontal size={13} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <PraxisText size="xs" weight="semibold">
                          {def.label}
                        </PraxisText>
                        <PraxisBadge label={def.field_type} variant="info" />
                        {def.default_hidden && <PraxisBadge label="Local default" variant="neutral" />}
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <PraxisIconButton
                      size="sm"
                      variant={pinnedFieldIds.includes(def.id) ? 'secondary' : 'ghost'}
                      icon={pinnedFieldIds.includes(def.id) ? <PinOff size={13} /> : <Pin size={13} />}
                      ariaLabel={
                        pinnedFieldIds.includes(def.id)
                          ? `Unpin ${def.label} from Filter Bar`
                          : `Pin ${def.label} to Filter Bar`
                      }
                      onClick={() => void togglePinField(def.id)}
                    />
                    {selectedIds.length > 0 && (
                      <PraxisIconButton
                        size="sm"
                        variant="ghost"
                        icon={isHiddenHere ? <EyeOff size={13} /> : <Eye size={13} />}
                        ariaLabel={
                          isHiddenHere
                            ? `Show ${def.label} on selected asset(s)`
                            : `Hide ${def.label} on selected asset(s)`
                        }
                        onClick={() => void setFieldVisibility(selectedIds, def.id, !isHiddenHere)}
                      />
                    )}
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
                </div>
              );
            })
          )}
        </div>
      </div>
    </StudioDialog>
  );
};
