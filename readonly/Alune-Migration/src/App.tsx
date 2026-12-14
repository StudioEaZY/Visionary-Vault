import React, { useState } from 'react';
import PreviewMap from './components/PreviewMap';
import MigrationRunner from './components/MigrationRunner';
import { Database, Play, RefreshCw, FolderSearch, Map as MapIcon, Zap } from 'lucide-react';

export default function App() {
  const [libraryPath, setLibraryPath] = useState('MOCK');
  const [mapData, setMapData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<'map' | 'migrate'>('map');

  const fetchMap = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/library-map?path=${encodeURIComponent(libraryPath)}`);
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to fetch map');
      }
      const data = await res.json();
      setMapData(data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-gray-900 flex flex-col font-sans">
      <header className="bg-gray-900 text-white p-4 flex items-center justify-between shadow-md">
        <div className="flex items-center gap-2">
          <Database className="w-6 h-6 text-blue-400" />
          <h1 className="text-xl font-bold tracking-tight">Alune <span className="text-gray-400 font-normal">Migration Tool</span></h1>
        </div>
        <div className="flex bg-gray-800 rounded-lg p-1">
          <button
            onClick={() => setActiveTab('map')}
            className={`flex items-center gap-2 px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${activeTab === 'map' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-white hover:bg-gray-700'}`}
          >
            <MapIcon className="w-4 h-4" />
            Phase 0: Preview Map
          </button>
          <button
            onClick={() => setActiveTab('migrate')}
            className={`flex items-center gap-2 px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${activeTab === 'migrate' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-white hover:bg-gray-700'}`}
          >
            <Zap className="w-4 h-4" />
            Phase 1: Migrate
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col p-6 gap-6 max-w-[1600px] mx-auto w-full">
        {/* Global Controls */}
        <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 shadow-sm flex flex-col gap-4">
          <div className="flex items-end gap-4">
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">Eagle Library Path (Source)</label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <FolderSearch className="h-4 w-4 text-gray-400" />
                </div>
                <input
                  type="text"
                  value={libraryPath}
                  onChange={(e) => setLibraryPath(e.target.value)}
                  className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-md leading-5 bg-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                  placeholder="D:\Eagle Library.library (Use 'MOCK' for preview)"
                />
              </div>
            </div>
            {activeTab === 'map' && (
              <button
                onClick={fetchMap}
                disabled={loading}
                className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50"
              >
                {loading ? (
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Play className="w-4 h-4 mr-2" />
                )}
                Generate Preview Map
              </button>
            )}
          </div>
          
          {error && activeTab === 'map' && (
            <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md border border-red-100">
              {error}
            </div>
          )}
        </div>

        {activeTab === 'map' ? (
          /* Graph Area */
          <div className="flex-1 min-h-[600px] bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden flex flex-col">
            <div className="p-4 border-b border-gray-200 bg-gray-50 font-semibold flex justify-between items-center">
              <span>Migration Graph</span>
              {mapData && (
                <span className="text-sm font-normal text-gray-500">
                  {mapData.graph.nodes.length} Nodes • {mapData.graph.links.length} Links
                </span>
              )}
            </div>
            <div className="flex-1 relative">
              {loading ? (
                <div className="absolute inset-0 flex items-center justify-center bg-white bg-opacity-80 z-10">
                  <div className="flex flex-col items-center gap-3">
                    <RefreshCw className="w-8 h-8 text-blue-500 animate-spin" />
                    <div className="text-gray-500 font-medium">Analyzing Library...</div>
                  </div>
                </div>
              ) : mapData ? (
                <div className="absolute inset-0">
                  <PreviewMap data={mapData} libraryPath={libraryPath} />
                </div>
              ) : (
                <div className="absolute inset-0 flex items-center justify-center text-gray-400">
                  Enter a library path and click Generate Preview Map
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Migration Runner Area */
          <MigrationRunner libraryPath={libraryPath} mapData={mapData} />
        )}
      </main>
    </div>
  );
}
