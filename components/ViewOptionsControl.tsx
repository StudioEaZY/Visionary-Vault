import React from 'react';
import type { DisplayMode } from '../App';
import type { SortBy, GroupBy, ViewOptions, SortField, SortOrder } from '../types';
import { CheckIcon, SortAscIcon, GroupByIcon, TextFieldsIcon, ExtensionIcon, ViewSidebarIcon } from './Icons';

// --- Display Mode Icons ---
const Icon: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = 'w-5 h-5' }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">{children}</svg>
);
const GridIcon = (props: {className?: string}) => <Icon {...props}><path d="M4 4h6v6H4V4zm10 0h6v6h-6V4zM4 14h6v6H4v-6zm10 14h6v6h-6v-6z" /></Icon>;
const LandscapeIcon = (props: {className?: string}) => <Icon {...props}><path d="M3 6h18v12H3V6z" /></Icon>;
const WaterfallIcon = (props: {className?: string}) => <Icon {...props}><path d="M6 4h4v10H6V4zm8 0h4v16h-4V4zM6 16h4v4H6v-4z" /></Icon>;
const ListIcon = (props: {className?: string}) => <Icon {...props}><path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z" /></Icon>;
const JustifiedIcon = (props: {className?: string}) => <Icon {...props}><path d="M3 6h18v4H3V6zm0 6h12v4H3v-4zm14 0h4v4h-4v-4zm-14 6h18v2H3v-2z" /></Icon>;

const displayModes: { id: DisplayMode, title: string, icon: React.FC<{className?: string}> }[] = [
  { id: 'grid', title: 'Grid', icon: GridIcon }, { id: 'landscape', title: 'Landscape', icon: LandscapeIcon },
  { id: 'waterfall', title: 'Waterfall', icon: WaterfallIcon }, { id: 'list', title: 'List', icon: ListIcon },
  { id: 'justified', title: 'Justified', icon: JustifiedIcon },
];

const sortFields: { id: SortField, title: string }[] = [
    { id: 'id', title: 'Date Added' }, { id: 'title', title: 'Name' },
    { id: 'size', title: 'Size' }, { id: 'width', title: 'Width' },
];

const groupOptions: { id: GroupBy, title: string}[] = [
    { id: 'none', title: 'None'}, { id: 'folder', title: 'Folder'}, { id: 'fileType', title: 'File Type'},
]

interface ViewOptionsControlProps {
    displayMode: DisplayMode; onSetDisplayMode: (mode: DisplayMode) => void;
    sortBy: SortBy; onSetSortBy: React.Dispatch<React.SetStateAction<SortBy>>;
    groupBy: GroupBy; onSetGroupBy: React.Dispatch<React.SetStateAction<GroupBy>>;
    viewOptions: ViewOptions; onSetViewOptions: React.Dispatch<React.SetStateAction<ViewOptions>>;
}

const Section: React.FC<{ title: string, icon: React.ReactNode, children: React.ReactNode }> = ({ title, icon, children }) => (
    <div>
        <h3 className="text-xs font-bold text-slate-400 mb-2 flex items-center gap-2 px-2">
            {icon} {title}
        </h3>
        {children}
    </div>
);

const Switch: React.FC<{ checked: boolean, onCheckedChange: (checked: boolean) => void }> = ({ checked, onCheckedChange }) => (
    <label className="switch">
        <input type="checkbox" checked={checked} onChange={(e) => onCheckedChange(e.target.checked)} />
        <span className="slider"></span>
    </label>
);


const ViewOptionsControl: React.FC<ViewOptionsControlProps> = ({ displayMode, onSetDisplayMode, sortBy, onSetSortBy, groupBy, onSetGroupBy, viewOptions, onSetViewOptions }) => {

    const handleSortFieldChange = (field: SortField) => onSetSortBy(prev => ({ ...prev, field }));
    const handleSortOrderChange = (order: SortOrder) => onSetSortBy(prev => ({ ...prev, order }));
    
    return (
        <div className="w-80 bg-[#1F2024]/90 backdrop-blur-xl border border-white/10 rounded-xl shadow-2xl p-3 space-y-4 animate-pop-in">
            {/* Display Section */}
            <Section title="DISPLAY" icon={<GridIcon className="w-4 h-4" />}>
                <div className="flex items-center border border-white/10 rounded-lg p-0.5 bg-[#121317]">
                    {displayModes.map(mode => (
                        <button key={mode.id} onClick={() => onSetDisplayMode(mode.id)}
                            className={`flex-1 p-1.5 rounded-md ${displayMode === mode.id ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-white'}`}
                            title={mode.title}
                        ><mode.icon /></button>
                    ))}
                </div>
            </Section>

            {/* Sort Section */}
            <Section title="SORT BY" icon={<SortAscIcon className="w-4 h-4" />}>
                <div className="bg-[#121317] rounded-lg border border-white/10 p-1">
                    <div className="grid grid-cols-2 gap-1">
                        {sortFields.map(field => (
                            <button key={field.id} onClick={() => handleSortFieldChange(field.id)}
                                className={`px-2 py-1 text-sm rounded ${sortBy.field === field.id ? 'bg-white/10 text-white font-semibold' : 'text-slate-300 hover:bg-white/5'}`}>
                                {field.title}
                            </button>
                        ))}
                    </div>
                    <div className="flex items-center p-1 mt-1 border-t border-white/5">
                        <span className="text-xs text-slate-400 mr-auto">Order</span>
                        <button onClick={() => handleSortOrderChange('asc')} className={`px-2 py-0.5 rounded text-xs ${sortBy.order === 'asc' ? 'bg-white/10 text-white' : 'hover:bg-white/5'}`}>Asc</button>
                        <button onClick={() => handleSortOrderChange('desc')} className={`px-2 py-0.5 rounded text-xs ${sortBy.order === 'desc' ? 'bg-white/10 text-white' : 'hover:bg-white/5'}`}>Desc</button>
                    </div>
                </div>
            </Section>

            {/* Group Section */}
            <Section title="GROUP BY" icon={<GroupByIcon className="w-4 h-4" />}>
                 <div className="flex items-center bg-[#121317] rounded-lg border border-white/10 p-1">
                    {groupOptions.map(opt => (
                        <button key={opt.id} onClick={() => onSetGroupBy(opt.id)}
                            className={`flex-1 text-center text-sm px-2 py-1 rounded capitalize ${groupBy === opt.id ? 'bg-white/10 text-white font-semibold' : 'text-slate-300 hover:bg-white/5'}`}>
                            {opt.title}
                        </button>
                    ))}
                </div>
            </Section>

            {/* Show Section */}
            <Section title="SHOW" icon={<CheckIcon className="w-4 h-4" />}>
                 <div className="bg-[#121317] rounded-lg border border-white/10 p-2 space-y-2">
                    <div className="flex items-center justify-between">
                        <label className="text-sm flex items-center gap-2"><TextFieldsIcon className="w-4 h-4 text-slate-400"/> Name</label>
                        <Switch checked={viewOptions.showName} onCheckedChange={c => onSetViewOptions(p => ({...p, showName: c}))} />
                    </div>
                     <div className="flex items-center justify-between">
                        <label className="text-sm flex items-center gap-2"><ExtensionIcon className="w-4 h-4 text-slate-400"/> Extension</label>
                        <Switch checked={viewOptions.showExtension} onCheckedChange={c => onSetViewOptions(p => ({...p, showExtension: c}))} />
                    </div>
                     <div className="flex items-center justify-between">
                        <label className="text-sm flex items-center gap-2"><ViewSidebarIcon className="w-4 h-4 text-slate-400"/> Left Sidebar</label>
                        <Switch checked={viewOptions.isLeftSidebarVisible} onCheckedChange={c => onSetViewOptions(p => ({...p, isLeftSidebarVisible: c}))} />
                    </div>
                     <div className="flex items-center justify-between">
                        <label className="text-sm flex items-center gap-2"><ViewSidebarIcon className="w-4 h-4 text-slate-400 rotate-180"/> Right Sidebar</label>
                        <Switch checked={viewOptions.isRightSidebarVisible} onCheckedChange={c => onSetViewOptions(p => ({...p, isRightSidebarVisible: c}))} />
                    </div>
                </div>
            </Section>
        </div>
    );
};

export default ViewOptionsControl;