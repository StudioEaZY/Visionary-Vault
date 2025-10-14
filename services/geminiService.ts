import { GoogleGenAI, Type } from "@google/genai";
import type { Folder, FolderCategory } from "../types";

async function urlToGenerativePart(url: string, mimeType: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch image: ${response.statusText}`);
  }
  const blob = await response.blob();
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

  return {
    inlineData: {
      data: base64,
      mimeType,
    },
  };
}


const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

export const isGeminiAvailable = (): boolean => !!process.env.API_KEY;

export const generateImageDescription = async (imageUrl: string): Promise<string> => {
  if (!isGeminiAvailable()) {
    return Promise.reject("API key is not configured. Cannot generate description.");
  }

  try {
    const imagePart = await urlToGenerativePart(imageUrl, 'image/jpeg');
    const textPart = {
      text: `Describe this image for an artist's inspiration gallery. Focus on the subject, style, mood, colors, and potential artistic concepts. Be descriptive and evocative, like an art director creating a note. The output should be a single paragraph of text.`,
    };
    
    const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [{ parts: [imagePart, textPart] }],
    });

    return response.text;
  } catch (error) {
    console.error("Error generating image description:", error);
    if (error instanceof Error) {
        return Promise.reject(`Failed to generate description: ${error.message}`);
    }
    return Promise.reject("An unknown error occurred while generating the description.");
  }
};

export const generateTags = async (imageUrl: string): Promise<string[]> => {
  if (!isGeminiAvailable()) {
      return Promise.reject("API key is not configured. Cannot generate tags.");
  }
  try {
      const imagePart = await urlToGenerativePart(imageUrl, 'image/jpeg');
      const textPart = {
          text: `Based on this image, suggest 5-7 relevant, single-word or two-word tags for a digital asset manager. Focus on subject, style, color, and mood.`,
      };
      
      const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: [{ parts: [imagePart, textPart] }],
          config: {
              responseMimeType: "application/json",
              responseSchema: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "A list of 5-7 relevant keywords or tags."
              }
          }
      });

      const json = JSON.parse(response.text);
      return Array.isArray(json) ? json : [];

  } catch (error) {
      console.error("Error generating tags:", error);
      if (error instanceof Error) {
          return Promise.reject(`Failed to generate tags: ${error.message}`);
      }
      return Promise.reject("An unknown error occurred while generating tags.");
  }
};


export const suggestFolder = async (imageUrl: string, folderCategories: FolderCategory[]): Promise<string> => {
  if (!isGeminiAvailable()) {
      return Promise.reject("API key is not configured. Cannot suggest folder.");
  }

  // Flatten folders and filter out main/special ones
  const availableFolders = folderCategories
      .filter(cat => cat.collapsible) // Only consider collapsible categories like 'Inspiration', 'Design Assets'
      .flatMap(cat => cat.folders)
      .map(folder => ({ id: folder.id, name: folder.name }));

  if (availableFolders.length === 0) {
    return Promise.reject("No suitable folders available for suggestion.");
  }

  try {
      const imagePart = await urlToGenerativePart(imageUrl, 'image/jpeg');
      const textPart = {
          text: `From the following list of folders, which is the best fit for this image? Consider the image's subject matter and style.
          Available folders: ${JSON.stringify(availableFolders)}`,
      };
      
      const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: [{ parts: [imagePart, textPart] }],
          config: {
              responseMimeType: "application/json",
              responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                      folderId: {
                          type: Type.STRING,
                          description: "The ID of the most suitable folder from the provided list."
                      }
                  },
                  required: ['folderId']
              }
          }
      });
      
      const json = JSON.parse(response.text);
      return json.folderId || '';

  } catch (error) {
      console.error("Error suggesting folder:", error);
      if (error instanceof Error) {
          return Promise.reject(`Failed to suggest folder: ${error.message}`);
      }
      return Promise.reject("An unknown error occurred while suggesting a folder.");
  }
};
