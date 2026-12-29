import { Qt6Style, VisualizerQualitySettings } from '../types';

const MAX_FRAMES_IN_FLIGHT = 10;
let framesInFlight = 0;
let resolvePushback: (() => void) | null = null;

export const performOfflineRender = async (
    audioSrc: string,
    canvas: HTMLCanvasElement,
    config: {
        width: number;
        height: number;
        bitrate: number;
        videoBitrate: number;
        videoBitrateMode: 'constant' | 'variable';
        fps: number;
        title: string;
        visualMode: 'cover' | 'qt6';
        qt6Style: Qt6Style;
        customVideo?: HTMLVideoElement | null;
        customBgType?: 'image' | 'video';
        exportFormat?: 'mp4' | 'webm';
        colorSpaceFix?: boolean;
        qualitySettings?: VisualizerQualitySettings;
    },
    onProgress: (progress: number) => void,
    onRenderFrame: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, time: number, data: Uint8Array | Float32Array, frameDeltaSec?: number) => void
) => {
    return new Promise<void>(async (resolve, reject) => {
        try {
            const worker = new Worker(new URL('./offlineRender.worker.ts', import.meta.url), { type: 'module' });
                        const fps = config.fps || 30;
            const format = config.exportFormat || 'mp4';
                        const filename = `${(config.title || 'video').replace(/[^a-z0-9]/gi, '_').toLowerCase()}_suno_architect.${format}`;

            let resolveWorkerReady: () => void;
            const workerReadyPromise = new Promise<void>((res) => { resolveWorkerReady = res; });

            worker.onmessage = (e) => {
                if (e.data.type === 'INIT_DONE') {
                    resolveWorkerReady();
                } else if (e.data.type === 'FRAME_ENCODED') {
                    framesInFlight--;
                    if (resolvePushback && framesInFlight < MAX_FRAMES_IN_FLIGHT) {
                        resolvePushback();
                        resolvePushback = null;
                    }
                                } else if (e.data.type === 'DONE') {
                    const handleDone = async () => {
                                                if (e.data.buffer) {
                            try {
                                const { fixVideoColors } = await import('./ffmpegColorFix');
                                const fixedBuffer = await fixVideoColors(e.data.buffer, format as any, (msg) => {
                                    console.log(msg);
                                });
                                
                                if (fileHandle) {
                                    const writable = await fileHandle.createWritable();
                                    await writable.write(fixedBuffer);
                                    await writable.close();
                                } else {
                                    triggerDownload(fixedBuffer, filename, format);
                                }
                            } catch (err) {
                                console.error("FFmpeg fix failed, falling back to raw buffer", err);
                                if (fileHandle) {
                                    const writable = await fileHandle.createWritable();
                                    await writable.write(e.data.buffer);
                                    await writable.close();
                                } else {
                                    triggerDownload(e.data.buffer, filename, format);
                                }
                            }
                        }
                        worker.terminate();
                        resolve();
                    };
                    handleDone();
                } else if (e.data.type === 'ERROR') {
                    worker.terminate();
                    reject(new Error(e.data.message));
                }
            };

            const response = await fetch(audioSrc);
            const arrayBuffer = await response.arrayBuffer();

            const audioContextClass = window.AudioContext || (window as any).webkitAudioContext;
            const tempCtx = new audioContextClass();
            const decodedBuffer = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
            
            const offlineCtx = new OfflineAudioContext(2, decodedBuffer.length, decodedBuffer.sampleRate);
            const source = offlineCtx.createBufferSource();
            source.buffer = decodedBuffer;
            
            const analyser = offlineCtx.createAnalyser();
            analyser.fftSize = 2048;
            analyser.smoothingTimeConstant = 0.8;
            source.connect(analyser);
            analyser.connect(offlineCtx.destination);
            source.start(0);

            const duration = source.buffer.duration;
            const totalFrames = Math.ceil(duration * fps);
            
            const renderCanvas = new OffscreenCanvas(config.width, config.height);
            const renderCtx = renderCanvas.getContext('2d', { alpha: false }) as OffscreenCanvasRenderingContext2D;
            
            const previewCtx = canvas.getContext('2d', { alpha: false })!;
            canvas.width = config.width;
            canvas.height = config.height;

                        let fileHandle: any = null;
            if ('showSaveFilePicker' in window) {
                try {
                    fileHandle = await (window as any).showSaveFilePicker({
                        suggestedName: filename,
                        types: [{ description: format === 'mp4' ? 'MP4 Video' : 'WebM Video', accept: format === 'mp4' ? { 'video/mp4': ['.mp4'] } : { 'video/webm': ['.webm'] } }],
                    });
                } catch (err: any) {
                    if (err.name === 'AbortError') return reject(new Error("Render Cancelled"));
                    console.warn("File System Access failed", err);
                }
            }

            const channelData = [];
            for (let i = 0; i < decodedBuffer.numberOfChannels; i++) {
                channelData.push(decodedBuffer.getChannelData(i));
            }

            let actualAudioBitrate = config.bitrate;
            if (actualAudioBitrate === 0) {
                const calculatedBitrate = Math.round((arrayBuffer.byteLength * 8) / decodedBuffer.duration);
                if (calculatedBitrate < 1000000) {
                    const standardBitrates = [64000, 96000, 128000, 160000, 192000, 256000, 320000];
                    let closest = standardBitrates[0];
                    let minDiff = Math.abs(calculatedBitrate - closest);
                    for (const br of standardBitrates) {
                        const diff = Math.abs(calculatedBitrate - br);
                        if (diff < minDiff) {
                            minDiff = diff;
                            closest = br;
                        }
                    }
                    actualAudioBitrate = closest;
                } else {
                    actualAudioBitrate = calculatedBitrate;
                }
                console.log(`Matched input audio bitrate: ${actualAudioBitrate} bps (Original: ${calculatedBitrate} bps)`);
            }

            const { customVideo, bitrate, ...workerConfig } = config;

                        worker.postMessage({
                type: 'INIT',
                config: { ...workerConfig, bitrate: actualAudioBitrate }, 
                fps,
                fileHandle: null, // Force the worker to use BufferTarget so we can intercept the buffer for FFmpeg
                audioData: {
                    channels: channelData,
                    sampleRate: decodedBuffer.sampleRate,
                    length: decodedBuffer.length,
                    numberOfChannels: decodedBuffer.numberOfChannels
                }
            });

            await workerReadyPromise;

            let frameIndex = 0;
            const keyframeIntervalSec = config.qualitySettings?.keyframeIntervalSec ?? 2;
            const keyframeFrameStep = Math.max(1, Math.round(fps * keyframeIntervalSec));

            const processFrame = async () => {
                const t = frameIndex / fps;

                if (framesInFlight >= MAX_FRAMES_IN_FLIGHT) {
                    await new Promise<void>(res => { resolvePushback = res; });
                }

                if (config.visualMode === 'cover' && config.customBgType === 'video' && config.customVideo) {
                    config.customVideo.currentTime = t % config.customVideo.duration;
                }

                const freqData = new Uint8Array(analyser.frequencyBinCount);
                if (config.qt6Style === 'wave') {
                    analyser.getByteTimeDomainData(freqData);
                } else {
                    analyser.getByteFrequencyData(freqData);
                }

                onRenderFrame(renderCtx, t, freqData, 1 / fps);
                previewCtx.drawImage(renderCanvas, 0, 0);

                const bitmap = renderCanvas.transferToImageBitmap();

                framesInFlight++;
                worker.postMessage({
                    type: 'ENCODE_FRAME',
                    bitmap,
                    time: t,
                    keyFrame: frameIndex % keyframeFrameStep === 0
                }, [bitmap]);

                frameIndex++;
                onProgress((frameIndex / totalFrames) * 100);

                if (frameIndex < totalFrames) {
                    offlineCtx.suspend(frameIndex / fps).then(processFrame).then(() => offlineCtx.resume());
                } else {
                    worker.postMessage({ type: 'FINALIZE' });
                    offlineCtx.resume();
                }
            };

            offlineCtx.suspend(0).then(processFrame).then(() => offlineCtx.resume());
            await offlineCtx.startRendering();

        } catch (e: any) {
            console.error("Offline render failed", e);
            reject(e);
        }
    });
};

const triggerDownload = (buffer: ArrayBuffer, filename: string, format: string) => {
    const mimeType = format === 'mp4' ? 'video/mp4' : 'video/webm';
    const blob = new Blob([buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
};










