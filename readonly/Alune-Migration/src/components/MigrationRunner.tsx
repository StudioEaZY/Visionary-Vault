import React, { useState, useEffect } from 'react';
import { Play, Pause, RotateCcw, FolderSearch, HardDrive, AlertTriangle, Settings2, Folder } from 'lucide-react';

interface MigrationRunnerProps {
  libraryPath: string;
  mapData?: any;
}

export default function MigrationRunner({ libraryPath, mapData }: MigrationRunnerProps) {
  const [targetPath, setTargetPath] = useState('C:\\Users\\Public\\Desktop\\Alune');
  const [chunkSize, setChunkSize] = useState(100);
  const [maxFiles, setMaxFiles] = useState<number | ''>('');
  const [excludedFolders, setExcludedFolders] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<any>(null);
  const [error, setError] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const fetchStatus = async () => {
    try {
      const res = await fetch(`/api/migrate/status?targetPath=${encodeURIComponent(targetPath)}`);
      const data = await res.json();
      setStatus(data);
    } catch (e) {
      console.error('Failed to fetch status');
    }
  };

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(() => {
      if (status?.status === 'running') {
        fetchStatus();
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [status?.status, targetPath]);

  useEffect(() => {
    setExcludedFolders(new Set());
  }, [mapData]);

  const folders = mapData?.graph?.nodes.filter((n: any) => n.type === 'folder' && n.id !== 'uncategorized') || [];
  const subfolderLinks = mapData?.graph?.links.filter((l: any) => l.type === 'subfolder') || [];

  const childrenMap = new Map<string, string[]>();
  const parentMap = new Map<string, string>();

  subfolderLinks.forEach((l: any) => {
    const sourceId = typeof l.source === 'object' ? l.source.id : l.source;
    const targetId = typeof l.target === 'object' ? l.target.id : l.target;
    if (!childrenMap.has(sourceId)) childrenMap.set(sourceId, []);
    childrenMap.get(sourceId)!.push(targetId);
    parentMap.set(targetId, sourceId);
  });

  const rootFolders = folders.filter((f: any) => !parentMap.has(f.id));

  const getAllDescendants = (folderId: string): string[] => {
    const children = childrenMap.get(folderId) || [];
    let desc = [...children];
    children.forEach(c => {
      desc = desc.concat(getAllDescendants(c));
    });
    return desc;
  };

  const toggleFolder = (folderId: string, exclude: boolean) => {
    setExcludedFolders(prev => {
      const next = new Set(prev);
      const descendants = getAllDescendants(folderId);
      if (exclude) {
        next.add(folderId);
        descendants.forEach(d => next.add(d));
      } else {
        next.delete(folderId);
        descendants.forEach(d => next.delete(d));
      }
      return next;
    });
  };

  const renderFolderTree = (folder: any, depth = 0) => {
    const isExcluded = excludedFolders.has(folder.id);
    const children = childrenMap.get(folder.id) || [];
    const childNodes = children.map(cid => folders.find((f: any) => f.id === cid)).filter(Boolean);

    return (
      <div key={folder.id} className="flex flex-col">
        <div className="flex items-center gap-2 py-1.5 hover:bg-gray-50 rounded pr-2" style={{ paddingLeft: `${depth * 1.5 + 0.5}rem` }}>
          <input
            type="checkbox"
            checked={isExcluded}
            onChange={(e) => toggleFolder(folder.id, e.target.checked)}
            disabled={status?.status === 'running'}
            className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 w-4 h-4 disabled:opacity-50"
          />
          <Folder className={`w-4 h-4 ${isExcluded ? 'text-gray-400' : 'text-amber-500'}`} />
          <span className={`text-sm select-none ${isExcluded ? 'text-gray-400 line-through' : 'text-gray-700'}`}>
            {folder.name}
          </span>
        </div>
        {childNodes.map(child => renderFolderTree(child, depth + 1))}
      </div>
    );
  };

  const handleStart = async () => {
    setError('');
    try {
      const excludeArray = Array.from(excludedFolders);
      const res = await fetch('/api/migrate/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          libraryPath, 
          targetPath, 
          chunkSize,
          maxFiles: maxFiles === '' ? undefined : Number(maxFiles),
          excludeFolders: excludeArray
        })
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error);
      }
      fetchStatus();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handlePause = async () => {
    try {
      await fetch('/api/migrate/pause', { method: 'POST' });
      fetchStatus();
    } catch (e) {
      console.error(e);
    }
  };

  const handleReset = async () => {
    if (!window.confirm('Are you sure? This will delete the migration checkpoint and index. You will need to delete the copied files manually if you want a completely clean slate.')) return;
    try {
      await fetch('/api/migrate/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath })
      });
      setTimeout(fetchStatus, 1500);
    } catch (e) {
      console.error(e);
    }
  };

  const isRunning = status?.status === 'running';
  const progress = status?.totalAssets ? (status.processedAssets / status.totalAssets) * 100 : 0;
  const currentChunk = status?.totalAssets ? Math.ceil(status.processedAssets / chunkSize) : 0;
  const totalChunks = status?.totalAssets ? Math.ceil(status.totalAssets / chunkSize) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-gray-50 p-6 rounded-xl border border-gray-200 shadow-sm flex flex-col gap-4">
        <div className="flex justify-between items-center border-b border-gray-200 pb-2">
          <h2 className="text-lg font-semibold text-gray-900">Migration Settings</h2>
          <button 
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1"
          >
            <Settings2 className="w-4 h-4" />
            {showAdvanced ? 'Hide Advanced' : 'Show Advanced'}
          </button>
        </div>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Target Directory (Alune)</label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <HardDrive className="h-4 w-4 text-gray-400" />
              </div>
              <input
                type="text"
                value={targetPath}
                onChange={(e) => setTargetPath(e.target.value)}
                disabled={isRunning}
                className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-md leading-5 bg-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm disabled:bg-gray-100"
              />
            </div>
          </div>
          
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Chunk Size (Assets per batch)</label>
            <input
              type="number"
              value={chunkSize}
              onChange={(e) => setChunkSize(Number(e.target.value))}
              disabled={isRunning}
              min="1"
              max="1000"
              className="block w-full px-3 py-2 border border-gray-300 rounded-md leading-5 bg-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm disabled:bg-gray-100"
            />
          </div>
        </div>

        {showAdvanced && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-gray-200 border-dashed">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Max Files to Process (Leave empty for all)</label>
              <input
                type="number"
                value={maxFiles}
                onChange={(e) => setMaxFiles(e.target.value === '' ? '' : Number(e.target.value))}
                disabled={isRunning}
                min="1"
                placeholder="e.g., 10"
                className="block w-full px-3 py-2 border border-gray-300 rounded-md leading-5 bg-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm disabled:bg-gray-100"
              />
              <p className="text-xs text-gray-500 mt-1">Useful for testing a small batch first.</p>
            </div>
            
            <div>
              <div className="flex justify-between items-end mb-2">
                <label className="block text-sm font-medium text-gray-700">Exclude Folders</label>
                {excludedFolders.size > 0 && (
                  <span className="text-xs font-medium text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                    {excludedFolders.size} excluded
                  </span>
                )}
              </div>
              {!mapData ? (
                <div className="text-sm text-gray-500 bg-gray-50 p-4 rounded-md border border-gray-200 text-center">
                  Generate a Preview Map first to select folders to exclude.
                </div>
              ) : (
                <div className="border border-gray-200 rounded-md max-h-64 overflow-y-auto bg-white p-2">
                  {rootFolders.length === 0 ? (
                    <div className="text-sm text-gray-500 p-2 text-center">No folders found in library.</div>
                  ) : (
                    rootFolders.map((f: any) => renderFolderTree(f))
                  )}
                </div>
              )}
              <p className="text-xs text-gray-500 mt-2">Assets ONLY in these folders will be skipped. Selecting a folder excludes all its subfolders.</p>
            </div>
          </div>
        )}

        {error && (
          <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md border border-red-100 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex gap-3 mt-2">
          {!isRunning ? (
            <button
              onClick={handleStart}
              className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
            >
              <Play className="w-4 h-4 mr-2" />
              {status?.processedAssets > 0 && status?.status !== 'completed' ? 'Resume Migration' : 'Start Migration'}
            </button>
          ) : (
            <button
              onClick={handlePause}
              className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-amber-600 hover:bg-amber-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-amber-500"
            >
              <Pause className="w-4 h-4 mr-2" />
              Pause
            </button>
          )}
          
          <button
            onClick={handleReset}
            disabled={isRunning}
            className="inline-flex items-center px-4 py-2 border border-gray-300 text-sm font-medium rounded-md shadow-sm text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4 mr-2" />
            Reset Checkpoint
          </button>
        </div>
      </div>

      {/* Progress Monitor */}
      <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm flex flex-col gap-4">
        <div className="flex justify-between items-end">
          <h2 className="text-lg font-semibold text-gray-900">Live Progress</h2>
          <div className="text-sm font-medium text-gray-500">
            Status: <span className={`uppercase font-bold ${status?.status === 'running' ? 'text-blue-600' : status?.status === 'completed' ? 'text-green-600' : 'text-amber-600'}`}>{status?.status || 'Idle'}</span>
          </div>
        </div>

        <div className="w-full bg-gray-200 rounded-full h-4 overflow-hidden">
          <div 
            className="bg-blue-600 h-4 transition-all duration-500 ease-out" 
            style={{ width: `${progress}%` }}
          ></div>
        </div>

        <div className="grid grid-cols-3 gap-4 text-center">
          <div className="bg-gray-50 p-3 rounded-lg border border-gray-100">
            <div className="text-2xl font-bold text-gray-900">{status?.processedAssets || 0} <span className="text-sm text-gray-500 font-normal">/ {status?.totalAssets || 0}</span></div>
            <div className="text-xs text-gray-500 uppercase tracking-wider mt-1">Assets Processed</div>
          </div>
          <div className="bg-gray-50 p-3 rounded-lg border border-gray-100">
            <div className="text-2xl font-bold text-gray-900">{currentChunk} <span className="text-sm text-gray-500 font-normal">/ {totalChunks}</span></div>
            <div className="text-xs text-gray-500 uppercase tracking-wider mt-1">Chunks</div>
          </div>
          <div className="bg-red-50 p-3 rounded-lg border border-red-100">
            <div className="text-2xl font-bold text-red-600">{status?.failed?.length || 0}</div>
            <div className="text-xs text-red-500 uppercase tracking-wider mt-1">Failed / Skipped</div>
          </div>
        </div>

        {/* Failed Logs */}
        {status?.failed && status.failed.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-semibold text-gray-900 mb-2">Error Logs</h3>
            <div className="bg-gray-900 rounded-lg p-3 max-h-60 overflow-y-auto">
              <ul className="space-y-2">
                {status.failed.map((f: any, i: number) => (
                  <li key={i} className="text-xs text-red-400 font-mono border-b border-gray-800 pb-2 last:border-0 last:pb-0">
                    <span className="text-gray-400">[{f.assetId}]</span> {f.name}: {f.error}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
