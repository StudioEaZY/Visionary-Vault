import React, { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Folder, File, Link as LinkIcon, Info, Image as ImageIcon } from 'lucide-react';

interface PreviewMapProps {
  data: {
    graph: {
      nodes: any[];
      links: any[];
    };
    index: any[];
  };
  libraryPath: string;
}

export default function PreviewMap({ data, libraryPath }: PreviewMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [selectedNode, setSelectedNode] = useState<any | null>(null);
  const [selectedIndexEntry, setSelectedIndexEntry] = useState<any | null>(null);
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    if (!data || !svgRef.current) return;

    const width = svgRef.current.clientWidth;
    const height = svgRef.current.clientHeight;

    // Clear previous graph
    d3.select(svgRef.current).selectAll('*').remove();

    const svg = d3.select(svgRef.current)
      .attr('viewBox', [0, 0, width, height]);

    const g = svg.append('g');

    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.1, 4])
      .on('zoom', (event) => {
        g.attr('transform', event.transform);
      });

    svg.call(zoom);

    // Create a copy of the data for D3 to mutate
    const nodes = data.graph.nodes.map(d => ({ ...d }));
    const links = data.graph.links.map(d => ({ ...d }));

    const isLargeGraph = nodes.length > 1000;

    const simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id((d: any) => d.id).distance(isLargeGraph ? 50 : 100))
      .force('charge', d3.forceManyBody().strength(isLargeGraph ? -50 : -300))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collide', d3.forceCollide().radius(isLargeGraph ? 10 : 30));

    // If the graph is very large, stop the simulation early to prevent freezing
    if (isLargeGraph) {
      simulation.stop();
      // Run it synchronously for a few ticks to get an initial layout, then stop
      for (let i = 0; i < 50; ++i) simulation.tick();
    }

    // Draw links
    const link = g.append('g')
      .attr('stroke-opacity', 0.6)
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('stroke', d => {
        if (d.type === 'primary_copy') return '#10b981'; // green
        if (d.type === 'hardlink') return '#3b82f6'; // blue
        if (d.type === 'symlink') return '#8b5cf6'; // purple
        return '#9ca3af'; // gray for subfolder
      })
      .attr('stroke-width', d => d.type === 'subfolder' ? 2 : 1.5)
      .attr('stroke-dasharray', d => d.type === 'symlink' ? '4,4' : 'none');

    // Draw nodes
    const node = g.append('g')
      .selectAll('g')
      .data(nodes)
      .join('g')
      .attr('cursor', 'pointer')
      .on('click', (event, d) => {
        setSelectedNode(d);
        setImageError(false);
        if (d.type === 'asset') {
          const entry = data.index.find(entry => entry.asset_id === d.id);
          setSelectedIndexEntry(entry);
        } else {
          setSelectedIndexEntry(null);
        }
      });

    node.append('circle')
      .attr('r', d => d.type === 'folder' ? 12 : (d.type === 'tag' ? 8 : 10))
      .attr('fill', d => {
        if (d.type === 'folder') return '#f59e0b'; // amber
        if (d.type === 'tag') return '#8b5cf6'; // purple
        return '#3b82f6'; // blue for asset
      })
      .attr('stroke', '#fff')
      .attr('stroke-width', 2);

    node.append('text')
      .text(d => d.name)
      .attr('x', 15)
      .attr('y', 4)
      .attr('font-size', '12px')
      .attr('fill', '#374151')
      .attr('class', 'select-none');

    simulation.on('tick', () => {
      link
        .attr('x1', (d: any) => d.source.x)
        .attr('y1', (d: any) => d.source.y)
        .attr('x2', (d: any) => d.target.x)
        .attr('y2', (d: any) => d.target.y);

      node
        .attr('transform', (d: any) => `translate(${d.x},${d.y})`);
    });

    return () => {
      simulation.stop();
    };
  }, [data]);

  return (
    <div className="flex h-full w-full bg-gray-50 border border-gray-200 rounded-lg overflow-hidden">
      <div className="flex-1 relative">
        <svg ref={svgRef} className="w-full h-full" />
        
        {/* Legend */}
        <div className="absolute bottom-4 left-4 bg-white p-3 rounded-md shadow-sm border border-gray-200 text-xs">
          <div className="font-semibold mb-2">Legend</div>
          <div className="flex items-center gap-2 mb-1"><div className="w-3 h-3 rounded-full bg-amber-500"></div> Folder</div>
          <div className="flex items-center gap-2 mb-1"><div className="w-3 h-3 rounded-full bg-blue-500"></div> Asset</div>
          <div className="flex items-center gap-2 mb-2"><div className="w-3 h-3 rounded-full bg-purple-500"></div> Tag</div>
          
          <div className="flex items-center gap-2 mb-1"><div className="w-4 h-0.5 bg-green-500"></div> Vault Copy</div>
          <div className="flex items-center gap-2 mb-1"><div className="w-4 h-0.5 bg-blue-500"></div> Hardlink</div>
          <div className="flex items-center gap-2 mb-1"><div className="w-4 h-0.5 bg-purple-500 border-t border-dashed"></div> Symlink</div>
        </div>
      </div>

      {/* Sidebar */}
      <div className="w-80 bg-white border-l border-gray-200 flex flex-col overflow-y-auto">
        <div className="p-4 border-b border-gray-200 bg-gray-50 font-semibold flex items-center gap-2">
          <Info className="w-4 h-4" />
          Node Details
        </div>
        
        <div className="p-4">
          {!selectedNode ? (
            <div className="text-gray-500 text-sm text-center mt-10">
              Click on a node to see its details and migration schema.
            </div>
          ) : (
            <div className="space-y-4">
              {selectedNode.type === 'asset' && libraryPath !== 'MOCK' && (
                <div className="w-full h-48 bg-gray-100 rounded-lg border border-gray-200 overflow-hidden flex items-center justify-center relative">
                  {!imageError ? (
                    <img 
                      src={`/api/image?libraryPath=${encodeURIComponent(libraryPath)}&assetId=${selectedNode.id}&ext=${selectedNode.ext}&name=${encodeURIComponent(selectedNode.name)}`}
                      alt={selectedNode.name}
                      className="max-w-full max-h-full object-contain"
                      onError={() => setImageError(true)}
                    />
                  ) : (
                    <div className="text-gray-400 flex flex-col items-center">
                      <ImageIcon className="w-8 h-8 mb-2 opacity-50" />
                      <span className="text-xs">Preview not available</span>
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="text-xs text-gray-500 uppercase font-semibold">Type</div>
                <div className="flex items-center gap-2 mt-1 font-medium">
                  {selectedNode.type === 'folder' && <Folder className="w-4 h-4 text-amber-500" />}
                  {selectedNode.type === 'asset' && <File className="w-4 h-4 text-blue-500" />}
                  {selectedNode.type === 'tag' && <div className="w-4 h-4 rounded-full bg-purple-500 flex items-center justify-center text-white text-[10px]">#</div>}
                  {selectedNode.type.toUpperCase()}
                </div>
              </div>

              <div>
                <div className="text-xs text-gray-500 uppercase font-semibold">Name</div>
                <div className="mt-1 text-sm break-all">{selectedNode.name}</div>
              </div>

              {selectedNode.type === 'asset' && selectedIndexEntry && (
                <div className="space-y-4 border-t border-gray-100 pt-4 mt-4">
                  <div className="bg-blue-50 p-3 rounded-md border border-blue-100">
                    <div className="text-xs text-blue-800 font-semibold mb-1">Link Status</div>
                    <div className="text-sm text-blue-900 font-mono">{selectedIndexEntry.link_status}</div>
                  </div>

                  <div>
                    <div className="text-xs text-gray-500 uppercase font-semibold">Vault Path</div>
                    <div className="mt-1 text-xs font-mono bg-gray-100 p-2 rounded break-all">
                      {selectedIndexEntry.vault_path}
                    </div>
                  </div>

                  {selectedIndexEntry.hardlinks.length > 0 && (
                    <div>
                      <div className="text-xs text-gray-500 uppercase font-semibold flex items-center gap-1">
                        <LinkIcon className="w-3 h-3" /> Hardlinks ({selectedIndexEntry.hardlinks.length})
                      </div>
                      <div className="mt-1 space-y-1">
                        {selectedIndexEntry.hardlinks.map((hl: any, i: number) => (
                          <div key={i} className="text-[10px] font-mono bg-blue-50 text-blue-800 p-1.5 rounded break-all">
                            {hl.path}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedIndexEntry.symlinks.length > 0 && (
                    <div>
                      <div className="text-xs text-gray-500 uppercase font-semibold flex items-center gap-1">
                        <LinkIcon className="w-3 h-3" /> Symlinks ({selectedIndexEntry.symlinks.length})
                      </div>
                      <div className="mt-1 space-y-1">
                        {selectedIndexEntry.symlinks.map((sl: any, i: number) => (
                          <div key={i} className="text-[10px] font-mono bg-purple-50 text-purple-800 p-1.5 rounded break-all">
                            {sl.path}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="text-xs text-gray-500 uppercase font-semibold mb-1">Index Schema Preview</div>
                    <pre className="text-[10px] bg-gray-900 text-gray-100 p-2 rounded overflow-x-auto">
                      {JSON.stringify(selectedIndexEntry, null, 2)}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
