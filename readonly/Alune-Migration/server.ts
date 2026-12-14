import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs/promises';
import { existsSync } from 'fs';

// Mock data from user prompt
import { mockMasterMetadata, mockAssetsMetadata } from './src/mockData';

const app = express();
const PORT = 3000;

app.use(express.json());

// --- MIGRATION ENGINE STATE ---
let isPaused = false;
let currentMigrationTask: Promise<void> | null = null;

// --- API ROUTES ---
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/image', (req, res) => {
  const { libraryPath, assetId, ext, name } = req.query;
  if (!libraryPath || !assetId || !ext || libraryPath === 'MOCK') {
    return res.status(404).send('Not found or MOCK');
  }
  
  const imagePath = path.join(libraryPath as string, 'images', `${assetId}.info`, `${assetId}.${ext}`);
  const originalNamePath = path.join(libraryPath as string, 'images', `${assetId}.info`, name ? `${name}.${ext}` : `${assetId}.${ext}`);
  
  if (existsSync(originalNamePath)) {
    res.sendFile(originalNamePath);
  } else if (existsSync(imagePath)) {
    res.sendFile(imagePath);
  } else {
    res.status(404).send('Image not found');
  }
});

app.get('/api/library-map', async (req, res) => {
  try {
    const libraryPath = req.query.path as string || 'MOCK';
    
    let masterMetadata;
    let assets = [];

    if (libraryPath === 'MOCK') {
      masterMetadata = mockMasterMetadata;
      assets = mockAssetsMetadata;
    } else {
      try {
        const masterPath = path.join(libraryPath, 'metadata.json');
        const masterContent = await fs.readFile(masterPath, 'utf-8');
        masterMetadata = JSON.parse(masterContent);
        
        const imagesPath = path.join(libraryPath, 'images');
        const imageFolders = await fs.readdir(imagesPath);
        
        for (const folder of imageFolders) {
          if (folder.endsWith('.info')) {
            try {
              const assetMetaPath = path.join(imagesPath, folder, 'metadata.json');
              const assetMetaContent = await fs.readFile(assetMetaPath, 'utf-8');
              assets.push(JSON.parse(assetMetaContent));
            } catch (e) {
              console.warn(`Could not read metadata for ${folder}`);
            }
          }
        }
      } catch (err: any) {
        return res.status(400).json({ 
          error: `Could not read library at ${libraryPath}. If you are in the web preview, it cannot access your local drives. You must download and run this app locally. Details: ${err.message}` 
        });
      }
    }

    const map = generateMigrationMap(masterMetadata, assets);
    res.json(map);
  } catch (error) {
    console.error('Error generating map:', error);
    res.status(500).json({ error: 'Failed to generate map' });
  }
});

// --- MIGRATION ENDPOINTS ---

app.post('/api/migrate/start', async (req, res) => {
  const { libraryPath, targetPath, chunkSize, maxFiles, excludeFolders } = req.body;
  if (!libraryPath || !targetPath) {
    return res.status(400).json({ error: 'libraryPath and targetPath are required' });
  }
  
  isPaused = false;
  
  if (!currentMigrationTask) {
    currentMigrationTask = runMigration(libraryPath, targetPath, chunkSize || 100, maxFiles, excludeFolders || [])
      .catch(err => console.error('Migration failed:', err))
      .finally(() => { currentMigrationTask = null; });
  }
  
  res.json({ message: 'Migration started' });
});

app.post('/api/migrate/pause', (req, res) => {
  isPaused = true;
  res.json({ message: 'Pausing after current chunk...' });
});

app.post('/api/migrate/reset', async (req, res) => {
  const { targetPath } = req.body;
  if (!targetPath) return res.status(400).json({ error: 'targetPath required' });
  
  isPaused = true;
  setTimeout(async () => {
    try {
      const indexDir = path.join(targetPath, '_index');
      const checkpointPath = path.join(indexDir, 'checkpoint.json');
      const relationshipsPath = path.join(indexDir, 'relationships.json');
      await fs.unlink(checkpointPath).catch(() => {});
      await fs.unlink(relationshipsPath).catch(() => {});
      res.json({ message: 'Reset successful' });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  }, 1000);
});

app.get('/api/migrate/status', async (req, res) => {
  const targetPath = req.query.targetPath as string;
  if (!targetPath) return res.status(400).json({ error: 'targetPath required' });

  try {
    const checkpointPath = path.join(targetPath, '_index', 'checkpoint.json');
    const content = await fs.readFile(checkpointPath, 'utf-8');
    res.json(JSON.parse(content));
  } catch (e) {
    res.json({ status: 'idle', processedAssets: 0, totalAssets: 0, failed: [] });
  }
});

// --- MIGRATION LOGIC ---

async function runMigration(libraryPath: string, targetPath: string, chunkSize: number, maxFiles?: number, excludeFolders: string[] = []) {
  const vaultDir = path.join(targetPath, '_vault');
  const indexDir = path.join(targetPath, '_index');
  const libraryDir = path.join(targetPath, 'library');
  
  const checkpointPath = path.join(indexDir, 'checkpoint.json');
  const relationshipsPath = path.join(indexDir, 'relationships.json');
  
  await fs.mkdir(vaultDir, { recursive: true });
  await fs.mkdir(indexDir, { recursive: true });
  await fs.mkdir(libraryDir, { recursive: true });
  
  let checkpoint: any;
  let relationships: any[] = [];
  
  try {
    checkpoint = JSON.parse(await fs.readFile(checkpointPath, 'utf-8'));
    relationships = JSON.parse(await fs.readFile(relationshipsPath, 'utf-8'));
  } catch (e) {
    // Initialize new migration
    let masterMetadata;
    let assets: any[] = [];

    if (libraryPath === 'MOCK') {
      masterMetadata = mockMasterMetadata;
      assets = mockAssetsMetadata;
    } else {
      const masterContent = await fs.readFile(path.join(libraryPath, 'metadata.json'), 'utf-8');
      masterMetadata = JSON.parse(masterContent);
      const imagesPath = path.join(libraryPath, 'images');
      const imageFolders = await fs.readdir(imagesPath);
      for (const folder of imageFolders) {
        if (folder.endsWith('.info')) {
          try {
            const assetMetaContent = await fs.readFile(path.join(imagesPath, folder, 'metadata.json'), 'utf-8');
            assets.push(JSON.parse(assetMetaContent));
          } catch (e) {}
        }
      }
    }

    if (maxFiles && maxFiles > 0) {
      assets = assets.slice(0, maxFiles);
    }

    const folderMap = new Map();
    const buildPaths = (folders: any[], parentPath: string = '') => {
      for (const f of folders) {
        const safeName = f.name.replace(/[<>:"/\\|?*]/g, '_');
        const currentPath = parentPath ? `${parentPath}/${safeName}` : safeName;
        folderMap.set(f.id, { ...f, fullPath: currentPath });
        if (f.children && f.children.length > 0) {
          buildPaths(f.children, currentPath);
        }
      }
    };
    buildPaths(masterMetadata.folders || []);

    checkpoint = {
      status: 'running',
      processedAssets: 0,
      totalAssets: assets.length,
      assets: assets,
      failed: [],
      folderMap: Array.from(folderMap.entries()),
      excludeFolders
    };
    
    await fs.writeFile(checkpointPath, JSON.stringify(checkpoint, null, 2));
    await fs.writeFile(relationshipsPath, JSON.stringify(relationships, null, 2));
  }
  
  checkpoint.status = 'running';
  const folderMap = new Map(checkpoint.folderMap);
  const currentExcludeFolders = checkpoint.excludeFolders || [];
  
  while (checkpoint.processedAssets < checkpoint.totalAssets && !isPaused) {
    const chunk = checkpoint.assets.slice(checkpoint.processedAssets, checkpoint.processedAssets + chunkSize);
    
    for (const asset of chunk) {
      try {
        const assetFolders = asset.folders || [];
        
        const isCompletelyExcluded = assetFolders.length > 0 && assetFolders.every((fid: string) => currentExcludeFolders.includes(fid));
        if (isCompletelyExcluded) {
          checkpoint.processedAssets++;
          continue;
        }

        // --- 1. VAULT SETUP ---
        const vaultAssetDir = path.join(vaultDir, asset.id);
        await fs.mkdir(vaultAssetDir, { recursive: true });
        await fs.mkdir(path.join(vaultAssetDir, '_history'), { recursive: true });
        
        const originalExt = asset.ext ? `.${asset.ext}` : '';
        const vaultOriginalPath = path.join(vaultAssetDir, `original${originalExt}`);
        const vaultMetadataPath = path.join(vaultAssetDir, 'metadata.json');
        
        if (libraryPath !== 'MOCK') {
           const sourcePath = path.join(libraryPath, 'images', `${asset.id}.info`, `${asset.name}${originalExt}`);
           try {
             await fs.copyFile(sourcePath, vaultOriginalPath);
           } catch (e) {
             const fallbackSource = path.join(libraryPath, 'images', `${asset.id}.info`, `${asset.id}${originalExt}`);
             await fs.copyFile(fallbackSource, vaultOriginalPath);
           }
        } else {
           await fs.writeFile(vaultOriginalPath, 'mock file content');
        }
        
        await fs.writeFile(vaultMetadataPath, JSON.stringify(asset, null, 2));
        
        // --- 2. LIBRARY SETUP (Hardlinks) ---
        const hardlinks = [];
        const safeAssetName = `${asset.name.replace(/[<>:"/\\|?*]/g, '_')}${originalExt}`;
        
        let linkedFolders = assetFolders.filter((fid: string) => !currentExcludeFolders.includes(fid));
        if (linkedFolders.length === 0) linkedFolders = ['uncategorized'];

        for (const folderId of linkedFolders) {
          const folderPath = folderId === 'uncategorized' ? 'Uncategorized' : (folderMap.get(folderId)?.fullPath || 'Uncategorized');
          const libDestDir = path.join(libraryDir, folderPath);
          const libDestPath = path.join(libDestDir, safeAssetName);
          
          await fs.mkdir(libDestDir, { recursive: true });
          if (libraryPath !== 'MOCK') {
            await fs.link(vaultOriginalPath, libDestPath).catch(e => {
              if (e.code !== 'EEXIST') throw e;
            });
          }
          hardlinks.push({ path: libDestPath, target_folder: folderId });
        }
        
        // --- 3. TAGS (Symlinks) ---
        const symlinks = [];
        const tags = asset.tags || [];
        for (const tag of tags) {
          const safeTag = tag.replace(/[<>:"/\\|?*]/g, '_');
          const slDestDir = path.join(libraryDir, '_Tags', safeTag);
          const slDestPath = path.join(slDestDir, safeAssetName);
          
          await fs.mkdir(slDestDir, { recursive: true });
          if (libraryPath !== 'MOCK') {
            try {
              await fs.symlink(vaultOriginalPath, slDestPath, 'file');
            } catch (e: any) {
              if (e.code !== 'EEXIST') {
                console.warn(`Symlink failed for tag ${tag}: ${e.message}`);
              }
            }
          }
          symlinks.push({ path: slDestPath, view_type: 'tag' });
        }
        
        // --- 4. UPDATE INDEX ---
        relationships.push({
          asset_id: asset.id,
          original_eagle_id: asset.id,
          vault_path: vaultOriginalPath,
          hardlinks,
          symlinks,
          link_status: hardlinks.length > 1 ? "hardlink" : "independent",
          metadata: asset
        });
        
      } catch (err: any) {
        checkpoint.failed.push({ assetId: asset.id, name: asset.name, error: err.message });
      }
      checkpoint.processedAssets++;
    }
    
    await fs.writeFile(checkpointPath, JSON.stringify(checkpoint, null, 2));
    await fs.writeFile(relationshipsPath, JSON.stringify(relationships, null, 2));
  }
  
  if (checkpoint.processedAssets >= checkpoint.totalAssets) {
    checkpoint.status = 'completed';
  } else if (isPaused) {
    checkpoint.status = 'paused';
  }
  await fs.writeFile(checkpointPath, JSON.stringify(checkpoint, null, 2));
}

// --- HELPER FOR PREVIEW MAP ---
function generateMigrationMap(masterMetadata: any, assets: any[]) {
  const folders = masterMetadata.folders || [];
  
  const folderMap = new Map();
  const flattenFolders = (folderList: any[], parentId: string | null = null) => {
    for (const f of folderList) {
      folderMap.set(f.id, { ...f, parentId });
      if (f.children && f.children.length > 0) {
        flattenFolders(f.children, f.id);
      }
    }
  };
  flattenFolders(folders);

  const nodes: any[] = [];
  const links: any[] = [];
  const indexEntries: any[] = [];

  folderMap.forEach((f) => {
    nodes.push({ id: f.id, type: 'folder', name: f.name, group: 'folder' });
    if (f.parentId) {
      links.push({ source: f.parentId, target: f.id, type: 'subfolder' });
    }
  });

  assets.forEach((asset) => {
    const assetId = asset.id;
    nodes.push({ id: assetId, type: 'asset', name: asset.name, ext: asset.ext, group: 'asset' });

    const assetFolders = asset.folders || [];
    let primaryFolderId = assetFolders.length > 0 ? assetFolders[0] : null;
    
    const hardlinks = [];
    
    if (primaryFolderId) {
      links.push({ source: primaryFolderId, target: assetId, type: 'primary_copy' });
      for (let i = 1; i < assetFolders.length; i++) {
        const folderId = assetFolders[i];
        links.push({ source: folderId, target: assetId, type: 'hardlink' });
        hardlinks.push({
          path: `library/${folderMap.get(folderId)?.name || folderId}/${asset.name}.${asset.ext}`,
          target_folder: folderId
        });
      }
    } else {
      nodes.push({ id: 'uncategorized', type: 'folder', name: 'Uncategorized', group: 'folder' });
      links.push({ source: 'uncategorized', target: assetId, type: 'primary_copy' });
      primaryFolderId = 'uncategorized';
    }

    const symlinks = [];
    const tags = asset.tags || [];
    tags.forEach((tag: string) => {
      const tagNodeId = `tag_${tag}`;
      if (!nodes.find(n => n.id === tagNodeId)) {
        nodes.push({ id: tagNodeId, type: 'tag', name: `#${tag}`, group: 'tag' });
      }
      links.push({ source: tagNodeId, target: assetId, type: 'symlink' });
      symlinks.push({ path: `library/_Tags/${tag}/${asset.name}.${asset.ext}`, view_type: 'tag' });
    });

    indexEntries.push({
      asset_id: assetId,
      original_eagle_id: assetId,
      vault_path: `_vault/${assetId}/original.${asset.ext}`,
      hardlinks,
      symlinks,
      link_status: hardlinks.length > 0 ? "hardlink" : "independent",
      metadata: asset
    });
  });

  return { graph: { nodes, links }, index: indexEntries };
}

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
