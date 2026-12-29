import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { ParsedSunoOutput, AlignedWord, FileContext, VertexPriority } from "../types";
import { GET_STRICT_OUTPUT_SUFFIX } from "../constants";

const withRetry = async <T>(operation: () => Promise<T>, maxRetries = 3): Promise<T> => {
    let lastError: any;
    for (let i = 0; i < maxRetries; i++) {
        try {
            return await operation();
        } catch (error: any) {
            lastError = error;
            const msg = error.message || "";
            if (msg.includes("503") || msg.includes("429") || msg.includes("overloaded") || msg.includes("quota")) {
                const delay = Math.pow(2, i) * 1000 + Math.random() * 500;
                console.warn(`Gemini API overloaded (503/429). Retrying in ${Math.round(delay)}ms... (Attempt ${i + 1}/${maxRetries})`);
                await new Promise(res => setTimeout(res, delay));
                continue;
            }
            throw error; 
        }
    }
    throw lastError;
};

/**
 * Custom fetch interceptor for GoogleGenAI.
 * When Vertex AI is enabled, instead of blindly hardcoding a project ID,
 * it calls the usual Vertex API endpoint. If the model is not found in the regional
 * default endpoint, Vertex returns an error response containing the project ID in its message.
 * We extract that project ID from the body, cache it, and retry the request at the global endpoint.
 */
export const createCustomFetch = (
  isVertex: boolean,
  vertexPriority?: VertexPriority
) => {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const requestUrl = input instanceof Request ? input.url : input.toString();
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    if (init?.headers && input instanceof Request) {
      new Headers(init.headers).forEach((val, key) => headers.set(key, val));
    }

    const isVertexActive = isVertex || (typeof localStorage !== 'undefined' && localStorage.getItem('is_vertex_key') === 'true');
    const priority = vertexPriority || (typeof localStorage !== 'undefined' ? (localStorage.getItem('vertex_priority') as VertexPriority) : null) || 'standard';

    if (isVertexActive) {
      if (priority === 'priority' || priority === 'flex') {
        headers.set('X-Vertex-AI-LLM-Request-Type', 'shared');
        headers.set('X-Vertex-AI-LLM-Shared-Request-Type', priority);
      } else if (priority === 'standard') {
        headers.delete('X-Vertex-AI-LLM-Request-Type');
        headers.delete('X-Vertex-AI-LLM-Shared-Request-Type');
      }
    }

    let body = init?.body;
    if (!body && input instanceof Request && input.body) {
      try {
        body = await input.clone().text();
      } catch (e) {
        console.warn("Could not read input body stream:", e);
      }
    }

    const requestOptions: RequestInit = {
      ...init,
      headers,
      ...(body ? { body } : {})
    };

    const toProxyUrl = (url: string) => {
      // In browser environment, proxy aiplatform.googleapis.com through /vertex-api
      // to prevent CORS preflight rejection when custom routing headers (priority/flex) are attached
      if (typeof window !== 'undefined' && url.startsWith('https://aiplatform.googleapis.com')) {
        return url.replace('https://aiplatform.googleapis.com', '/vertex-api');
      }
      return url;
    };

    if (isVertex && requestUrl.includes('publishers/google/models/')) {
      const urlParts = requestUrl.split('publishers/google/models/');
      const modelAndMethod = urlParts[1];

      // If we previously extracted and cached the project ID, attempt to use it directly
      const cachedProjectId = localStorage.getItem('vertex_project_id');
      if (cachedProjectId) {
        const globalUrl = toProxyUrl(`https://aiplatform.googleapis.com/v1beta1/projects/${cachedProjectId}/locations/global/publishers/google/models/${modelAndMethod}`);
        const cachedRes = await fetch(globalUrl, requestOptions);
        if (cachedRes.ok) {
          return cachedRes;
        }
        // If cached project ID is no longer valid (e.g. key changed), invalidate cache
        localStorage.removeItem('vertex_project_id');
      }

      // Call the usual API to allow Vertex AI to return the error containing the project ID
      const response = await fetch(toProxyUrl(requestUrl), requestOptions);
      if (response.ok) {
        return response;
      }

      // Clone response to inspect error body without consuming the original stream
      try {
        const cloned = response.clone();
        const errorText = await cloned.text();
        const match = errorText.match(/projects\/([^/`'"\s]+)\/locations\//);
        if (match && match[1]) {
          const extractedProjectId = match[1];
          localStorage.setItem('vertex_project_id', extractedProjectId);
          const globalUrl = toProxyUrl(`https://aiplatform.googleapis.com/v1beta1/projects/${extractedProjectId}/locations/global/publishers/google/models/${modelAndMethod}`);
          return await fetch(globalUrl, requestOptions);
        }
      } catch (err) {
        console.error("Failed to extract project ID from Vertex response:", err);
      }

      return response;
    }

    return fetch(toProxyUrl(requestUrl), requestOptions);
  };
};

export const generateSunoPrompt = async (
  userInput: string, 
  customApiKey?: string,
  systemInstruction?: string,
  geminiModel: string = "gemini-3.8-flash",
  contextFiles: FileContext[] = [],
  numTracks: number = 1,
  customVertexPriority?: VertexPriority
): Promise<ParsedSunoOutput[]> => {
  const apiKey = customApiKey || import.meta.env?.VITE_API_KEY; 

  if (!apiKey) {
    throw new Error("API Key missing.");
  }

  const isVertex = localStorage.getItem('is_vertex_key') === 'true';
  const vertexPriority = customVertexPriority || (localStorage.getItem('vertex_priority') as VertexPriority) || 'standard';

  const customFetch = createCustomFetch(isVertex, vertexPriority);
  
  const ai = new GoogleGenAI({ 
      apiKey, 
      vertexai: isVertex,
      httpOptions: { fetch: customFetch } 
  });

  if (!systemInstruction) {
      throw new Error("System Instruction is missing.");
  }

  const finalSystemInstruction = `${systemInstruction}\n\n${GET_STRICT_OUTPUT_SUFFIX(numTracks)}`;

  try {
    const parts: any[] = [];
    
    let hasAudio = false;
    let hasContextDocs = false;

    contextFiles.forEach(file => {
        const base64Data = file.data.includes(',') 
            ? file.data.split(',')[1] 
            : file.data;
            
        parts.push({
            inlineData: {
                mimeType: file.mimeType,
                data: base64Data
            }
        });
        
        if (file.mimeType.startsWith('audio/')) {
            hasAudio = true;
        } else {
            hasContextDocs = true;
        }
    });

    if (hasAudio) {
        parts.push({ text: `[CRITICAL INSTRUCTION: Audio files provided are STYLE REFERENCES. Analyze their tempo, instrumentation, genre, vocal style, and production characteristics. Use these details to generate the 'Style' and 'Advanced Parameters' for the songs.]` });
    }

    if (hasContextDocs) {
        parts.push({ text: `[CRITICAL INSTRUCTION: Text/PDF/Image documents provided are CONTEXT. Analyze their content, themes, mood, and narrative to generate the 'Lyrics' and 'Title' for the songs.]` });
    }

    if (contextFiles.length > 0) {
        const fileNames = contextFiles.map(f => f.name).join(', ');
        parts.push({ text: `[Context Files Provided: ${fileNames}]` });
    }

    if (userInput) {
        parts.push({ text: `${userInput}\n\nPlease generate an album containing exactly ${numTracks} tracks based on this idea.` });
    } else if (contextFiles.length > 0) {
        parts.push({ text: `Generate a professional Suno AI album of exactly ${numTracks} tracks based on the provided context files.` });
    }

    const response = await withRetry(() => ai.models.generateContent({
      model: geminiModel,
      contents: [{ role: 'user', parts }],
      config: {
        systemInstruction: finalSystemInstruction,
        temperature: 1.0,
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW
        },
      },
    }));

    const text = response.text || "";
    return parseMultipleResponses(text);
  } catch (error: any) {
    console.error("Gemini API Error:", error);
    const msg = error.message || "Failed to generate prompt.";
    throw new Error(msg);
  } 
};

// --- (Parsing helpers remain exactly the same) ---
const parseMultipleResponses = (fullText: string): ParsedSunoOutput[] => {
  const trackSplits = fullText.split(/--- TRACK \d+ ---/i).filter(s => s.trim().length > 10);
  
  if (trackSplits.length === 0) {
    const allMatches = extractCodeBlocks(fullText);
    const results: ParsedSunoOutput[] = [];
    for (let i = 0; i < allMatches.length; i += 6) {
        const chunk = allMatches.slice(i, i + 6);
        if (chunk.length >= 5) {
            results.push(constructParsedOutput(chunk, fullText));
        }
    }
    return results.length > 0 ? results : [constructParsedOutput([], fullText)];
  }

  return trackSplits.map(trackText => {
      const matches = extractCodeBlocks(trackText);
      return constructParsedOutput(matches, trackText);
  });
};

const extractCodeBlocks = (text: string): string[] => {
  const codeBlockRegex = /```(?:text|markdown)?\s*([\s\S]*?)\s*```/g;
  const matches: string[] = [];
  let match;
  while ((match = codeBlockRegex.exec(text)) !== null) {
    matches.push(match[1].trim());
  }
  return matches;
};

const constructParsedOutput = (matches: string[], rawText: string): ParsedSunoOutput => {
  const result: ParsedSunoOutput = {
    style: matches[0] || "",
    title: matches[1] || "",
    excludeStyles: matches[2] === "None" ? "" : (matches[2] || ""),
    advancedParams: matches[3] || "", 
    vocalGender: "None",
    weirdness: 50,
    styleInfluence: 50,
    lyricsWithTags: cleanTrailingHyphens(matches[4] || ""),
    lyricsAlone: cleanTrailingHyphens(matches[5] || ""),
    fullResponse: rawText,
  };

  const paramSource = result.advancedParams || rawText;
  const paramLines = paramSource.split('\n').filter(line => 
    line.toLowerCase().includes('vocal gender') || 
    line.toLowerCase().includes('weirdness') || 
    line.toLowerCase().includes('style influence')
  ).map(line => line.replace(/^[\s\*\-\u2022]+/, '').trim());

  if (paramLines.length > 0) {
    if (!result.advancedParams) result.advancedParams = paramLines.join('\n');
    paramLines.forEach(line => {
        const lowerLine = line.toLowerCase();
        if (lowerLine.includes('vocal gender')) {
            const val = line.split(':')[1]?.trim();
            if (val) result.vocalGender = val;
        } else if (lowerLine.includes('weirdness')) {
             const val = line.match(/(\d+)/);
             if (val) result.weirdness = parseInt(val[1], 10);
        } else if (lowerLine.includes('style influence')) {
             const val = line.match(/(\d+)/);
             if (val) result.styleInfluence = parseInt(val[1], 10);
        }
    });
  }

  return result;
};

const cleanTrailingHyphens = (text: string): string => {
    if (!text) return "";
    return text.replace(/[ \t]*[-–—]+[ \t]*$/gm, "");
};

// Update suggestVisualizerSettings with the exact same injected interceptor
export const suggestVisualizerSettings = async (
    customApiKey?: string,
    geminiModel: string = "gemini-3.8-flash",
    base64Image?: string,
    imageMimeType?: string,
    customVertexPriority?: VertexPriority
): Promise<{ font: string, activeColor: string, inactiveColor: string }> => {
    
    const apiKey = customApiKey || import.meta.env?.VITE_API_KEY;
  
    if (!apiKey) {
      throw new Error("API Key missing.");
    }
  
    const isVertex = localStorage.getItem('is_vertex_key') === 'true';
    const vertexPriority = customVertexPriority || (localStorage.getItem('vertex_priority') as VertexPriority) || 'standard';
  
    const customFetch = createCustomFetch(isVertex, vertexPriority);
  
    const ai = new GoogleGenAI({ 
        apiKey, 
        vertexai: isVertex,
        httpOptions: { fetch: customFetch }
    });
  
    const prompt = `Analyze this image (if provided) and suggest a font, active color, and inactive color for a lyric visualizer overlay.
    If no image is provided, suggest a cool combination.
    Format your response EXACTLY as a JSON object:
    {
        "font": "one of: Inter, sans-serif | Montserrat, sans-serif | Roboto, sans-serif | Lora, serif | Playfair Display, serif | Merriweather, serif | Courier New, monospace | Fira Code, monospace | Space Mono, monospace | Pacifico, cursive | Caveat, cursive | or any standard web font",
        "activeColor": "#HEX",
        "inactiveColor": "#HEX"
    }
    Make sure the active color pops against the background, and the inactive color is complementary but less prominent. Do not include markdown codeblocks around the JSON.`;
  
    try {
        const parts: any[] = [{ text: prompt }];
        if (base64Image && imageMimeType) {
            const b64Data = base64Image.includes(',') ? base64Image.split(',')[1] : base64Image;
            parts.push({
                inlineData: {
                    mimeType: imageMimeType,
                    data: b64Data
                }
            });
        }
  
        const response = await withRetry(() => ai.models.generateContent({
            model: geminiModel,
            contents: [{ role: 'user', parts }],
            config: {
                temperature: 0.7,
                responseMimeType: "application/json"
            }
        }));
  
        const text = response.text || "{}";
        return JSON.parse(text);
    } catch (e: any) {
        console.error("Gemini suggestion error:", e);
        throw new Error(e.message || "Failed to generate suggestions.");
    }
};
