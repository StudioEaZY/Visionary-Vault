import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ExternalLink,
  FolderOpen,
  GitBranch,
  Link2,
  Maximize2,
  Palette,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  ColorPalette,
  InspectorPanel,
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisIconButton,
  PraxisSelect,
  PraxisStatusDot,
  PraxisSwitch,
  PraxisText,
  PraxisTextArea,
  PraxisTextInput,
  PraxisToken,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport, type CustomFieldType, type FolderTreeNodeDto } from '../transport';
import { useVaultStore } from '../store/vaultStore';
import {
  formatBytes,
  formatDateShort,
  sharedStyles,
  tagBadgeColor,
} from '../styles/shared';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    overflowY: 'auto',
    padding: '10px',
    gap: '10px',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  previewBox: {
    width: '100%',
    height: '170px',
    flexShrink: 0,
    borderRadius: praxisVars.radiusControl,
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImg: {
    maxWidth: '100%',
    maxHeight: '100%',
    objectFit: 'contain',
  },
  swatchBtn: {
    width: '24px',
    height: '24px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    cursor: 'pointer',
    padding: 0,
  },
  stackCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  linkRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    padding: '5px 8px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceInset,
  },
  anchor: {
    fontSize: '12px',
    color: praxisVars.accentPrimary,
    textDecoration: 'none',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  propRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    fontSize: '12px',
  },
});

function flattenFolders(nodes: FolderTreeNodeDto[], prefix = ''): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  for (const n of nodes) {
    const label = prefix ? `${prefix} / ${n.name}` : n.name;
    out.push({ id: n.id, label });
    out.push(...flattenFolders(n.children, label));
  }
  return out;
}

export const InspectorPanelView: React.FC = () => {
  const stats = useVaultStore((s) => s.stats);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const detailLoading = useVaultStore((s) => s.detailLoading);
  const folders = useVaultStore((s) => s.folders);
  const fieldDefs = useVaultStore((s) => s.fieldDefs);

  const updateEntryMeta = useVaultStore((s) => s.updateEntryMeta);
  const renameEntryOnDisk = useVaultStore((s) => s.renameEntryOnDisk);
  const setEntryLinks = useVaultStore((s) => s.setEntryLinks);
  const setEntryPalette = useVaultStore((s) => s.setEntryPalette);
  const createAndAssignTag = useVaultStore((s) => s.createAndAssignTag);
  const unassignTags = useVaultStore((s) => s.unassignTags);
  const assignEntriesToFolder = useVaultStore((s) => s.assignEntriesToFolder);
  const unassignEntriesFromFolder = useVaultStore((s) => s.unassignEntriesFromFolder);
  const defineField = useVaultStore((s) => s.defineField);
  const setFieldValue = useVaultStore((s) => s.setFieldValue);
  const addRelation = useVaultStore((s) => s.addRelation);
  const removeRelation = useVaultStore((s) => s.removeRelation);
  const softDeleteEntries = useVaultStore((s) => s.softDeleteEntries);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const aiDescribeEntry = useVaultStore((s) => s.aiDescribeEntry);
  const aiSuggestTags = useVaultStore((s) => s.aiSuggestTags);
  const aiSuggestFolders = useVaultStore((s) => s.aiSuggestFolders);
  const addToast = useVaultStore((s) => s.addToast);

  const [titleDraft, setTitleDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [filenameDraft, setFilenameDraft] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [newLinkInput, setNewLinkInput] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickedHex, setPickedHex] = useState('#3B82F6');
  const [showNewFieldForm, setShowNewFieldForm] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState('');
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomFieldType>('text');
  const [relPred, setRelPred] = useState('inspired_by');
  const [relObjId, setRelObjId] = useState('');
  const [imgErr, setImgErr] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<{
    description?: string;
    tags?: string[];
    folders?: Array<{ folder_id: string; name: string; score: number }>;
  } | null>(null);

  useEffect(() => {
    setTitleDraft(selectedDetail?.title ?? '');
    setNoteDraft(selectedDetail?.note ?? '');
    setFilenameDraft(selectedDetail?.filename ?? '');
    setImgErr(false);
    setAiResult(null);
  }, [selectedDetail?.id, selectedDetail?.title, selectedDetail?.note, selectedDetail?.filename]);

  const flatFolders = flattenFolders(folders);

  if (selectedIds.length === 0) {
    return (
      <div {...stylex.props(styles.root)}>
        <InspectorPanel title="Vault Telemetry" subtitle="vvault-core">
          <div {...stylex.props(styles.stackCol)}>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">
                Runtime
              </PraxisText>
              <PraxisBadge label={vaultTransport.runtimeKind.toUpperCase()} variant="info" />
            </div>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">
                Active Entries
              </PraxisText>
              <PraxisText type="code" size="xs" tabularNums>
                {stats?.total_entries ?? 0}
              </PraxisText>
            </div>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">
                Roots / Tags / Folders
              </PraxisText>
              <PraxisText type="code" size="xs" tabularNums>
                {stats?.total_roots ?? 0} / {stats?.total_tags ?? 0} / {stats?.total_folders ?? 0}
              </PraxisText>
            </div>
            <div {...stylex.props(styles.propRow)}>
              <PraxisText size="xs" color="secondary">
                Sidecars Created
              </PraxisText>
              <PraxisBadge label="0" variant="success" />
            </div>
          </div>
        </InspectorPanel>
        <PraxisText type="supporting" size="xs">
          Select any asset card to inspect and edit tags, custom fields, relations, notes, or rename files on disk.
        </PraxisText>
      </div>
    );
  }

  if (selectedIds.length > 1) {
    return (
      <div {...stylex.props(styles.root)}>
        <InspectorPanel title={`${selectedIds.length} Items Selected`} subtitle="Batch Actions">
          <div {...stylex.props(styles.stackCol)}>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <PraxisTextInput
                value={newTagInput}
                onChange={setNewTagInput}
                onEnter={(val) => {
                  if (val.trim()) {
                    void createAndAssignTag(selectedIds, val);
                    setNewTagInput('');
                  }
                }}
                placeholder="Assign tag to selected..."
                ariaLabel="Batch assign tag"
              />
              <PraxisButton
                label="Tag"
                variant="primary"
                onClick={() => {
                  if (newTagInput.trim()) {
                    void createAndAssignTag(selectedIds, newTagInput);
                    setNewTagInput('');
                  }
                }}
              />
            </div>

            {flatFolders.length > 0 && (
              <PraxisSelect
                ariaLabel="Assign selected to folder"
                value={flatFolders[0].id}
                options={flatFolders.map((f) => ({ value: f.id, label: `Add to: ${f.label}` }))}
                onChange={(fid) => void assignEntriesToFolder(fid, selectedIds)}
                fullWidth
              />
            )}

            <PraxisButton
              label={`Move ${selectedIds.length} Items to Trash`}
              variant="secondary"
              icon={<Trash2 size={13} />}
              onClick={() => void softDeleteEntries(selectedIds)}
            />
          </div>
        </InspectorPanel>
      </div>
    );
  }

  if (!selectedDetail) {
    return (
      <div {...stylex.props(styles.root)}>
        <PraxisText size="sm" color="secondary">
          {detailLoading ? 'Loading entry details...' : 'Select an entry'}
        </PraxisText>
      </div>
    );
  }

  const d = selectedDetail;

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.previewBox)}>
        {d.ext === 'colour' && d.palette.length > 0 ? (
          <div style={{ display: 'flex', width: '100%', height: '100%' }}>
            {d.palette.map((hex) => (
              <div key={hex} style={{ flex: 1, backgroundColor: hex }} title={hex} />
            ))}
          </div>
        ) : !imgErr ? (
          <img
            src={vaultTransport.resolveThumbUrl(d.id, d.filename)}
            alt={d.title}
            onError={() => setImgErr(true)}
            {...stylex.props(styles.previewImg)}
          />
        ) : (
          <PraxisHeading level={5}>.{d.ext.toUpperCase()}</PraxisHeading>
        )}
      </div>

      <PraxisButton
        label="Open Full Lightbox"
        variant="secondary"
        icon={<Maximize2 size={13} />}
        onClick={() => openLightbox(d.id)}
      />

      <InspectorPanel title="AI Assist" subtitle="Local & Gemini">
        <div {...stylex.props(styles.stackCol)}>
          <div {...stylex.props(sharedStyles.rowWrap)}>
            <PraxisButton
              label="Describe"
              variant="secondary"
              icon={<Sparkles size={12} />}
              isDisabled={aiBusy}
              onClick={() => {
                setAiBusy(true);
                void aiDescribeEntry(d.id)
                  .then((description) => {
                    if (description) {
                      setAiResult((prev) => ({ ...prev, description }));
                    }
                  })
                  .finally(() => setAiBusy(false));
              }}
            />
            <PraxisButton
              label="Suggest Tags"
              variant="secondary"
              isDisabled={aiBusy}
              onClick={() => {
                setAiBusy(true);
                void aiSuggestTags(d.id)
                  .then((tags) => setAiResult((prev) => ({ ...prev, tags })))
                  .finally(() => setAiBusy(false));
              }}
            />
            <PraxisButton
              label="Suggest Folders"
              variant="secondary"
              isDisabled={aiBusy}
              onClick={() => {
                setAiBusy(true);
                void aiSuggestFolders(d.id)
                  .then((folders) => setAiResult((prev) => ({ ...prev, folders })))
                  .finally(() => setAiBusy(false));
              }}
            />
          </div>

          {aiResult?.description && (
            <div {...stylex.props(styles.stackCol)}>
              <PraxisText size="xs" color="secondary">
                {aiResult.description}
              </PraxisText>
              <PraxisButton
                label="Append to Entry Note"
                variant="ghost"
                onClick={() => {
                  const next = d.note
                    ? `${d.note}\n\n${aiResult.description}`
                    : aiResult.description!;
                  setNoteDraft(next);
                  void updateEntryMeta(d.id, undefined, next);
                }}
              />
            </div>
          )}

          {aiResult?.tags && aiResult.tags.length > 0 && (
            <div {...stylex.props(sharedStyles.rowWrap)}>
              {aiResult.tags.map((tag) => (
                <PraxisButton
                  key={tag}
                  label={`+ #${tag}`}
                  variant="ghost"
                  onClick={() => void createAndAssignTag([d.id], tag)}
                />
              ))}
            </div>
          )}

          {aiResult?.folders && aiResult.folders.length > 0 && (
            <div {...stylex.props(sharedStyles.rowWrap)}>
              {aiResult.folders.map((f) => (
                <PraxisButton
                  key={f.folder_id}
                  label={`+ 📁 ${f.name}`}
                  variant="ghost"
                  onClick={() => void assignEntriesToFolder(f.folder_id, [d.id])}
                />
              ))}
            </div>
          )}
        </div>
      </InspectorPanel>

      <InspectorPanel title="Identity & Disk" subtitle={`#${d.id}`}>
        <div {...stylex.props(styles.stackCol)}>
          <div {...stylex.props(styles.stackCol)}>
            <PraxisTextInput
              value={titleDraft}
              onChange={setTitleDraft}
              onEnter={(val) => void updateEntryMeta(d.id, val, undefined)}
              clearable={false}
              ariaLabel="Entry title"
            />
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" color="secondary">
                Display Title
              </PraxisText>
              <PraxisButton
                label="Save Title"
                variant="secondary"
                onClick={() => void updateEntryMeta(d.id, titleDraft, undefined)}
              />
            </div>
          </div>

          {d.root_id !== null && (
            <div {...stylex.props(styles.stackCol)}>
              <PraxisTextInput
                value={filenameDraft}
                onChange={setFilenameDraft}
                onEnter={(val) => {
                  if (val.trim() && val !== d.filename) {
                    void renameEntryOnDisk(d.id, val.trim());
                  }
                }}
                clearable={false}
                ariaLabel="Physical filename on disk"
              />
              <div {...stylex.props(sharedStyles.rowBetween)}>
                <PraxisText size="xs" color="secondary">
                  File on Disk
                </PraxisText>
                <PraxisButton
                  label="Rename Disk"
                  variant="secondary"
                  onClick={() => {
                    if (filenameDraft.trim() && filenameDraft !== d.filename) {
                      void renameEntryOnDisk(d.id, filenameDraft.trim());
                    }
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </InspectorPanel>

      <InspectorPanel title="Tags & Inheritance" defaultCollapsed={false}>
        <div {...stylex.props(styles.stackCol)}>
          <div {...stylex.props(sharedStyles.rowWrap)}>
            {d.tags.map((t) => (
              <PraxisToken
                key={t.id}
                label={t.name}
                color={tagBadgeColor(t.color)}
                onRemove={() => void unassignTags([d.id], [t.id])}
              />
            ))}
            {d.inherited_tags.map((t) => (
              <PraxisToken
                key={`inh-${t.id}`}
                label={`↑ ${t.name}`}
                color="purple"
              />
            ))}
          </div>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisTextInput
              value={newTagInput}
              onChange={setNewTagInput}
              onEnter={(val) => {
                if (val.trim()) {
                  void createAndAssignTag([d.id], val);
                  setNewTagInput('');
                }
              }}
              placeholder="Add or create tag..."
              ariaLabel="Add tag"
            />
            <PraxisIconButton
              icon={<Plus size={14} />}
              ariaLabel="Add tag"
              variant="primary"
              onClick={() => {
                if (newTagInput.trim()) {
                  void createAndAssignTag([d.id], newTagInput);
                  setNewTagInput('');
                }
              }}
            />
          </div>
        </div>
      </InspectorPanel>

      <InspectorPanel
        title="Color Palette"
        headerExtra={
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<Palette size={13} />}
            ariaLabel="Add palette swatch"
            onClick={() => setPickerOpen((v) => !v)}
          />
        }
      >
        <div {...stylex.props(styles.stackCol)}>
          <div {...stylex.props(sharedStyles.rowWrap)}>
            {d.palette.map((hex) => (
              <button
                key={hex}
                type="button"
                title={`Copy ${hex} (Right-click to remove)`}
                style={{ backgroundColor: hex }}
                {...stylex.props(styles.swatchBtn)}
                onClick={() => {
                  void navigator.clipboard?.writeText(hex);
                  addToast(`Copied ${hex}`, 'info');
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  void setEntryPalette(
                    d.id,
                    d.palette.filter((c) => c !== hex),
                  );
                }}
              />
            ))}
          </div>
          {pickerOpen && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <ColorPalette value={pickedHex} onChange={setPickedHex} />
              <PraxisButton
                label={`Add Swatch ${pickedHex}`}
                variant="primary"
                onClick={() => {
                  if (!d.palette.includes(pickedHex)) {
                    void setEntryPalette(d.id, [...d.palette, pickedHex]);
                  }
                  setPickerOpen(false);
                }}
              />
            </div>
          )}
        </div>
      </InspectorPanel>

      <InspectorPanel title="Folders & Notes">
        <div {...stylex.props(styles.stackCol)}>
          <div {...stylex.props(sharedStyles.rowWrap)}>
            {d.folders.map((f) => (
              <PraxisToken
                key={f.id}
                label={f.name}
                onRemove={() => void unassignEntriesFromFolder(f.id, [d.id])}
              />
            ))}
          </div>
          {flatFolders.length > 0 && (
            <PraxisSelect
              size="sm"
              ariaLabel="Assign folder"
              value={flatFolders[0].id}
              options={flatFolders.map((f) => ({ value: f.id, label: `Assign -> ${f.label}` }))}
              onChange={(fid) => void assignEntriesToFolder(fid, [d.id])}
              fullWidth
            />
          )}
          <PraxisTextArea
            value={noteDraft}
            onChange={setNoteDraft}
            onSubmit={(val) => void updateEntryMeta(d.id, undefined, val)}
            placeholder="Markdown notes..."
            rows={3}
            maxLength={10000}
            ariaLabel="Markdown notes"
          />
          <PraxisButton
            label="Save Note"
            variant="secondary"
            onClick={() => void updateEntryMeta(d.id, undefined, noteDraft)}
          />
        </div>
      </InspectorPanel>

      <InspectorPanel
        title="Custom Fields"
        headerExtra={
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<Plus size={13} />}
            ariaLabel="Define custom field"
            onClick={() => setShowNewFieldForm((v) => !v)}
          />
        }
      >
        <div {...stylex.props(styles.stackCol)}>
          {showNewFieldForm && (
            <div {...stylex.props(styles.stackCol)}>
              <PraxisTextInput
                value={newFieldKey}
                onChange={setNewFieldKey}
                placeholder="key (e.g. license)"
                ariaLabel="Field key"
              />
              <PraxisTextInput
                value={newFieldLabel}
                onChange={setNewFieldLabel}
                placeholder="Label (e.g. License)"
                ariaLabel="Field label"
              />
              <PraxisSelect<CustomFieldType>
                size="sm"
                ariaLabel="Field type"
                value={newFieldType}
                options={[
                  { value: 'text', label: 'Text' },
                  { value: 'multiline', label: 'Multiline' },
                  { value: 'number', label: 'Number' },
                  { value: 'date', label: 'Date' },
                  { value: 'url', label: 'URL' },
                  { value: 'boolean', label: 'Boolean' },
                ]}
                onChange={setNewFieldType}
                fullWidth
              />
              <PraxisButton
                label="Create Field"
                variant="primary"
                onClick={() => {
                  if (newFieldKey.trim() && newFieldLabel.trim()) {
                    void defineField({
                      key: newFieldKey.trim(),
                      label: newFieldLabel.trim(),
                      field_type: newFieldType,
                    });
                    setNewFieldKey('');
                    setNewFieldLabel('');
                    setShowNewFieldForm(false);
                  }
                }}
              />
            </div>
          )}

          {fieldDefs.map((def) => {
            const existing = d.custom_fields.find((cf) => cf.field_id === def.id);
            const curVal = existing?.value;
            if (def.field_type === 'boolean') {
              return (
                <PraxisSwitch
                  key={def.id}
                  label={def.label}
                  checked={Boolean(curVal)}
                  onChange={(next) => void setFieldValue(d.id, def.id, next)}
                />
              );
            }
            if (def.field_type === 'dropdown' && def.options.length > 0) {
              return (
                <div key={def.id} {...stylex.props(styles.stackCol)}>
                  <PraxisText size="xs" color="secondary">
                    {def.label}
                  </PraxisText>
                  <PraxisSelect
                    size="sm"
                    value={typeof curVal === 'string' ? curVal : def.options[0]}
                    options={def.options.map((o) => ({ value: o, label: o }))}
                    onChange={(next) => void setFieldValue(d.id, def.id, next)}
                    fullWidth
                  />
                </div>
              );
            }
            return (
              <FieldValueRow
                key={`${d.id}-${def.id}`}
                label={def.label}
                initial={curVal !== undefined && curVal !== null ? String(curVal) : ''}
                isNumber={def.field_type === 'number'}
                onCommit={(raw) => {
                  const val = def.field_type === 'number' ? Number(raw) : raw;
                  void setFieldValue(d.id, def.id, val);
                }}
              />
            );
          })}
        </div>
      </InspectorPanel>

      <InspectorPanel title="Typed Relations (RDF)">
        <div {...stylex.props(styles.stackCol)}>
          {d.relations.map((rel) => (
            <div key={rel.id} {...stylex.props(styles.linkRow)}>
              <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                <GitBranch size={11} /> {rel.predicate} → {rel.object_kind}:{rel.object_id}
              </PraxisText>
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<Trash2 size={11} />}
                ariaLabel="Remove relation"
                onClick={() => void removeRelation(rel.id)}
              />
            </div>
          ))}
          <div {...stylex.props(styles.stackCol)}>
            <PraxisTextInput
              value={relPred}
              onChange={setRelPred}
              clearable={false}
              placeholder="predicate"
              ariaLabel="Relation predicate"
            />
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <PraxisTextInput
                  value={relObjId}
                  onChange={setRelObjId}
                  onEnter={(val) => {
                    if (relPred.trim() && val.trim()) {
                      void addRelation({
                        subject_kind: 'entry',
                        subject_id: String(d.id),
                        predicate: relPred.trim(),
                        object_kind: 'entry',
                        object_id: val.trim(),
                      });
                      setRelObjId('');
                    }
                  }}
                  clearable={false}
                  placeholder="target entry ID"
                  ariaLabel="Relation target ID"
                />
              </div>
              <PraxisIconButton
                icon={<Plus size={13} />}
                ariaLabel="Add relation"
                variant="secondary"
                onClick={() => {
                  if (relPred.trim() && relObjId.trim()) {
                    void addRelation({
                      subject_kind: 'entry',
                      subject_id: String(d.id),
                      predicate: relPred.trim(),
                      object_kind: 'entry',
                      object_id: relObjId.trim(),
                    });
                    setRelObjId('');
                  }
                }}
              />
            </div>
          </div>
        </div>
      </InspectorPanel>

      <InspectorPanel title="Links & File Properties">
        <div {...stylex.props(styles.stackCol)}>
          {d.links.map((url) => (
            <div key={url} {...stylex.props(styles.linkRow)}>
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                {...stylex.props(styles.anchor)}
              >
                <Link2 size={11} /> {url}
              </a>
              <PraxisIconButton
                size="sm"
                variant="ghost"
                icon={<Trash2 size={11} />}
                ariaLabel="Remove link"
                onClick={() =>
                  void setEntryLinks(
                    d.id,
                    d.links.filter((l) => l !== url),
                  )
                }
              />
            </div>
          ))}
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisTextInput
              value={newLinkInput}
              onChange={setNewLinkInput}
              onEnter={(val) => {
                if (val.trim()) {
                  void setEntryLinks(d.id, [...d.links, val.trim()]);
                  setNewLinkInput('');
                }
              }}
              placeholder="https://..."
              ariaLabel="Add external URL"
            />
            <PraxisIconButton
              icon={<Plus size={13} />}
              ariaLabel="Add URL"
              variant="secondary"
              onClick={() => {
                if (newLinkInput.trim()) {
                  void setEntryLinks(d.id, [...d.links, newLinkInput.trim()]);
                  setNewLinkInput('');
                }
              }}
            />
          </div>

          <div {...stylex.props(sharedStyles.divider)} />

          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">
              Link Status
            </PraxisText>
            <PraxisStatusDot
              label={d.link_status}
              status={d.link_status === 'ok' ? 'success' : 'warning'}
            />
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">
              Dimensions
            </PraxisText>
            <PraxisText type="code" size="xs" tabularNums>
              {d.width > 0 && d.height > 0 ? `${d.width} × ${d.height}` : '—'}
            </PraxisText>
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">
              Size
            </PraxisText>
            <PraxisText type="code" size="xs" tabularNums>
              {formatBytes(d.size_bytes)}
            </PraxisText>
          </div>
          <div {...stylex.props(styles.propRow)}>
            <PraxisText size="xs" color="secondary">
              Modified
            </PraxisText>
            <PraxisText type="code" size="xs">
              {formatDateShort(d.modified_at)}
            </PraxisText>
          </div>
          {d.rel_path && (
            <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
              {d.rel_path}
            </PraxisText>
          )}
          <div {...stylex.props(sharedStyles.rowCompact)}>
            {vaultTransport.runtimeKind === 'tauri' && (
              <PraxisButton
                label="Reveal in OS"
                variant="secondary"
                icon={<FolderOpen size={13} />}
                onClick={() =>
                  void vaultTransport
                    .revealInOs(d.id)
                    .catch((e) => addToast(String(e), 'error'))
                }
              />
            )}
            <PraxisButton
              label="Open Source"
              variant="ghost"
              icon={<ExternalLink size={13} />}
              onClick={() => window.open(vaultTransport.resolveAssetUrl(d.id), '_blank')}
            />
          </div>
        </div>
      </InspectorPanel>
    </div>
  );
};

const FieldValueRow: React.FC<{
  label: string;
  initial: string;
  isNumber: boolean;
  onCommit: (raw: string) => void;
}> = ({ label, initial, isNumber, onCommit }) => {
  const [val, setVal] = useState(initial);
  useEffect(() => setVal(initial), [initial]);

  const submit = (raw = val) => {
    if (!isNumber || !Number.isNaN(Number(raw))) {
      onCommit(raw);
    }
  };

  return (
    <div {...stylex.props(styles.stackCol)}>
      <PraxisText size="xs" color="secondary">
        {label}
      </PraxisText>
      <div {...stylex.props(sharedStyles.rowCompact)}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <PraxisTextInput
            value={val}
            onChange={setVal}
            onEnter={submit}
            clearable={false}
            ariaLabel={label}
          />
        </div>
        <PraxisButton label="Set" variant="ghost" onClick={() => submit()} />
      </div>
    </div>
  );
};
