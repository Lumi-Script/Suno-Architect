import { ParsedSunoOutput } from "../types";
import { SUNO_MODEL_MAPPINGS } from "../constants";
import { formatAuthHeader } from "./sunoApi";

export const CAPTCHA_REQUIRED_ERROR = "Captcha required - generate a track on Suno";

const parseSunoErrorResponse = async (response: Response): Promise<string> => {
  const errorText = await response.text();
  let errorMessage = `Status ${response.status}`;

  try {
    const jsonErr = JSON.parse(errorText);
    if (jsonErr.detail) errorMessage = jsonErr.detail;
    if (jsonErr.message) errorMessage = jsonErr.message;
    if (jsonErr.error) errorMessage = jsonErr.error;
  } catch (e) {
    // Fallback if not JSON
    const cleanText = errorText.replace(/<[^>]*>?/gm, '').substring(0, 200);
    if (cleanText) errorMessage = cleanText;
  }

  return errorMessage;
};

export const checkSunoCaptcha = async (cookie: string): Promise<boolean> => {
  if (!cookie) {
    throw new Error("Suno Cookie/Token is missing.");
  }

  const CHECK_ENDPOINT = "/api/c/check";
  const headers = formatAuthHeader(cookie);

  const response = await fetch(CHECK_ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify({ ctype: "generation" }),
  });

  if (!response.ok) {
    const errorMessage = await parseSunoErrorResponse(response);
    throw new Error(`Suno API Failed: ${errorMessage}`);
  }

  const data = await response.json();
  return data?.required === true || String(data?.required).toLowerCase() === "true";
};

export const triggerSunoGeneration = async (
  data: ParsedSunoOutput, 
  cookie: string,
  model: string = SUNO_MODEL_MAPPINGS[0]?.value || "chirp-hawk",
  personaId?: string,
  audioWeight?: number,
  workspaceId?: string,
  captchaToken?: string
): Promise<any> => {
  if (!cookie) {
    throw new Error("Suno Cookie/Token is missing.");
  }

  let cleanedCaptchaToken = (captchaToken || "").trim();
  if (
    (cleanedCaptchaToken.startsWith('"') && cleanedCaptchaToken.endsWith('"')) ||
    (cleanedCaptchaToken.startsWith("'") && cleanedCaptchaToken.endsWith("'"))
  ) {
    cleanedCaptchaToken = cleanedCaptchaToken.slice(1, -1).trim();
  }

  // Run /api/c/check preflight before calling generation endpoint
  const captchaRequired = await checkSunoCaptcha(cookie);
  if (captchaRequired && !cleanedCaptchaToken) {
    throw new Error(CAPTCHA_REQUIRED_ERROR);
  }

  // Use the proxy endpoint to avoid CORS issues and manage headers
  const API_ENDPOINT = "/api/generate/v2/";
  
  // Normalize 0-100 to 0.0-1.0
  const weirdness = typeof data.weirdness === 'number' ? data.weirdness / 100 : 0.5;
  const styleWeight = typeof data.styleInfluence === 'number' ? data.styleInfluence / 100 : 0.5;
  const aWeightNormalized = audioWeight !== undefined ? audioWeight / 100 : 1;

  // Resolve persona ID to UUID if passed as a name
  let resolvedPersonaId = personaId;
  if (resolvedPersonaId) {
    try {
      const cached = localStorage.getItem('suno_personas');
      if (cached) {
        const personas = JSON.parse(cached);
        if (Array.isArray(personas)) {
          const match = personas.find((p: any) => p && (p.name === resolvedPersonaId || p.id === resolvedPersonaId));
          if (match && match.id) {
            resolvedPersonaId = match.id;
          }
        }
      }
    } catch (_) {}
  }

  // Construct payload for Custom Mode
  const payload = {
    prompt: data.lyricsWithTags || "",
    tags: data.style || "",
    negative_tags: data.excludeStyles || "",
    title: data.title || "Suno Architect Generation",
    make_instrumental: !data.lyricsWithTags && !!data.style,
    mv: model, // Dynamic Model selection
    continue_clip_id: null,
    continue_at: null,
    generation_type: "TEXT",
    token: captchaRequired ? cleanedCaptchaToken : null,
    ...(workspaceId && workspaceId !== 'default' && workspaceId !== 'drafts' ? { project_id: workspaceId } : {}),
    ...(resolvedPersonaId ? { 
        persona_id: resolvedPersonaId, 
        task: "vox",
        override_fields: ["prompt", "tags"]
    } : {
        override_fields: []
    }),
    metadata: {
        create_mode: "custom",
        control_sliders: {
            weirdness_constraint: weirdness,
            style_weight: styleWeight,
            ...(resolvedPersonaId ? { audio_weight: aWeightNormalized } : {})
        },
        can_control_sliders: [
            "weirdness_constraint",
            "style_weight"
        ]
    }
  };

  try {
    const headers = formatAuthHeader(cookie);

    const response = await fetch(API_ENDPOINT, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorMessage = await parseSunoErrorResponse(response);
      throw new Error(`Suno API Failed: ${errorMessage}`);
    }

    return await response.json();
  } catch (error: any) {
    console.error("Suno Proxy API Error:", error);
    throw error;
  }
};

export const updateSunoMetadata = async (clipId: string, data: ParsedSunoOutput, cookie: string): Promise<any> => {
    if (!cookie) throw new Error("No cookie provided");

    // Point to the metadata proxy
    const PROXY_ENDPOINT = `/api/gen/${clipId}/set_metadata/`;
    
    // Construct payload
    const payload = {
      "title": data.title || "Untitled",
      "lyrics": data.lyricsAlone || "", // Use clean lyrics
      "caption": "",
      "caption_mentions": {
        "user_mentions": []
      },
      "remove_image_cover": false,
      "remove_video_cover": false
    };

    try {
        const headers: Record<string, string> = {
            "Content-Type": "application/json",
        };

        const trimmedCookie = cookie.trim();
        if (trimmedCookie.startsWith("ey")) {
             headers["Authorization"] = `Bearer ${trimmedCookie}`;
        } else {
             headers["X-Suno-Cookie"] = trimmedCookie;
        }

        const response = await fetch(PROXY_ENDPOINT, {
            method: "POST",
            headers: headers,
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
             const errorText = await response.text();
             console.warn("Metadata update failed for " + clipId, errorText);
             return null;
        }
        
        return await response.json();
    } catch (e) {
        console.error("Failed to update metadata", e);
        return null; 
    }
};

export const createSunoPlaylist = async (name: string, cookie: string): Promise<any> => {
    if (!cookie) throw new Error("No cookie provided");

    const PROXY_ENDPOINT = `/api/playlist/create/`;
    const payload = {
        name,
        description: "Generated by Suno Architect"
    };

    try {
        const headers: Record<string, string> = {
            "Content-Type": "application/json",
        };

        const trimmedCookie = cookie.trim();
        if (trimmedCookie.startsWith("ey")) {
             headers["Authorization"] = `Bearer ${trimmedCookie}`;
        } else {
             headers["X-Suno-Cookie"] = trimmedCookie;
        }

        const response = await fetch(PROXY_ENDPOINT, {
            method: "POST",
            headers: headers,
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
             const errorText = await response.text();
             console.warn("Playlist creation failed", errorText);
             return null;
        }
        
        return await response.json();
    } catch (e) {
        console.error("Failed to create playlist", e);
        return null; 
    }
};

export const updateSunoPlaylistClips = async (playlistId: string, clipIds: string[], cookie: string): Promise<any> => {
    if (!cookie) throw new Error("No cookie provided");

    const PROXY_ENDPOINT = `/api/playlist/update_clips/`;
    const payload = {
        playlist_id: playlistId,
        update_type: "add",
        metadata: {
            clip_ids: clipIds
        },
        recommendation_metadata: {}
    };

    try {
        const headers: Record<string, string> = {
            "Content-Type": "application/json",
        };

        const trimmedCookie = cookie.trim();
        if (trimmedCookie.startsWith("ey")) {
             headers["Authorization"] = `Bearer ${trimmedCookie}`;
        } else {
             headers["X-Suno-Cookie"] = trimmedCookie;
        }

        const response = await fetch(PROXY_ENDPOINT, {
            method: "POST",
            headers: headers,
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
             const errorText = await response.text();
             console.warn("Playlist update failed for " + playlistId, errorText);
             return null;
        }
        
        return await response.json();
    } catch (e) {
        console.error("Failed to update playlist", e);
        return null; 
    }
};
