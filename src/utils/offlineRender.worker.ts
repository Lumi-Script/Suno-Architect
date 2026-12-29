import { 
    Output, 
    Mp4OutputFormat, 
    WebMOutputFormat,
    BufferTarget, 
    StreamTarget, 
    CanvasSource, 
    AudioBufferSource 
} from 'mediabunny';

if (typeof globalThis.AudioBuffer === 'undefined') {
    (globalThis as any).AudioBuffer = class AudioBuffer {
        length: number;
        numberOfChannels: number;
        sampleRate: number;
        duration: number;
        _channels: Float32Array[];

        constructor(options: { length: number; numberOfChannels: number; sampleRate: number }) {
            this.length = options.length;
            this.numberOfChannels = options.numberOfChannels;
            this.sampleRate = options.sampleRate;
            this.duration = this.length / this.sampleRate;
            this._channels = new Array(this.numberOfChannels);
        }

        getChannelData(channel: number) {
            return this._channels[channel];
        }

        copyToChannel(source: Float32Array, channelNumber: number, bufferOffset = 0) {
            if (!this._channels[channelNumber]) {
                this._channels[channelNumber] = new Float32Array(this.length);
            }
            this._channels[channelNumber].set(source, bufferOffset);
        }

        copyFromChannel(destination: Float32Array, channelNumber: number, bufferOffset = 0) {
            const source = this._channels[channelNumber].subarray(bufferOffset, bufferOffset + destination.length);
            destination.set(source);
        }
    };
}

let output: Output;
let videoSource: CanvasSource;
let audioSource: AudioBufferSource;
let offscreenCanvas: OffscreenCanvas;
let offscreenCtx: OffscreenCanvasRenderingContext2D;
let fallbackTarget: BufferTarget | undefined;
let fps: number = 60;
let currentExportFormat: 'mp4' | 'webm' = 'mp4';
let applyColorSpaceFix: boolean = true;

const VP9_LEVELS = [
    { maxPictureSize: 36864, maxBitrate: 200000, level: '10' },
    { maxPictureSize: 73728, maxBitrate: 800000, level: '11' },
    { maxPictureSize: 122880, maxBitrate: 1800000, level: '20' },
    { maxPictureSize: 245760, maxBitrate: 3600000, level: '21' },
    { maxPictureSize: 552960, maxBitrate: 7200000, level: '30' },
    { maxPictureSize: 983040, maxBitrate: 12000000, level: '31' },
    { maxPictureSize: 2228224, maxBitrate: 18000000, level: '40' },
    { maxPictureSize: 2228224, maxBitrate: 30000000, level: '41' },
    { maxPictureSize: 8912896, maxBitrate: 60000000, level: '50' },
    { maxPictureSize: 8912896, maxBitrate: 120000000, level: '51' },
    { maxPictureSize: 8912896, maxBitrate: 180000000, level: '52' },
    { maxPictureSize: 35651584, maxBitrate: 180000000, level: '60' },
    { maxPictureSize: 35651584, maxBitrate: 240000000, level: '61' },
    { maxPictureSize: 35651584, maxBitrate: 480000000, level: '62' },
];

type HardwareAccel = 'no-preference' | 'prefer-hardware' | 'prefer-software';

const resolveVp9EncoderSettings = async (
    vp9Profile: string | undefined,
    width: number,
    height: number,
    bitrate: number,
    hardwareAcceleration: HardwareAccel,
    bitrateMode: 'constant' | 'variable',
    frameRate: number
): Promise<{ fullCodecString?: string; hardwareAcceleration: HardwareAccel }> => {
    const profileMap: Record<string, { profile: string; bitDepth: string }> = {
        '444': { profile: '01', bitDepth: '08' },
        '10bit': { profile: '02', bitDepth: '10' },
        '10bit444': { profile: '03', bitDepth: '10' },
    };

    const chosen = vp9Profile ? profileMap[vp9Profile] : undefined;
    if (!chosen) {
        return { hardwareAcceleration };
    }

    const pictureSize = width * height;
    const levelInfo = VP9_LEVELS.find(l => pictureSize <= l.maxPictureSize && bitrate <= l.maxBitrate)
        ?? VP9_LEVELS[VP9_LEVELS.length - 1];
    const candidateCodec = `vp09.${chosen.profile}.${levelInfo.level}.${chosen.bitDepth}`;

    if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
        return { fullCodecString: candidateCodec, hardwareAcceleration };
    }

    const baseCheck = {
        codec: candidateCodec,
        width,
        height,
        bitrate,
        bitrateMode,
        framerate: frameRate,
        latencyMode: 'quality' as const,
    };

    try {
        const directSupport = await VideoEncoder.isConfigSupported({ ...baseCheck, hardwareAcceleration });
        if (directSupport.supported) {
            return { fullCodecString: candidateCodec, hardwareAcceleration };
        }
        if (hardwareAcceleration !== 'prefer-software') {
            const softSupport = await VideoEncoder.isConfigSupported({ ...baseCheck, hardwareAcceleration: 'prefer-software' });
            if (softSupport.supported) {
                console.info(`VP9 profile ${candidateCodec} using software encoder fallback.`);
                return { fullCodecString: candidateCodec, hardwareAcceleration: 'prefer-software' };
            }
        }
    } catch (err) {
        console.warn(`VP9 profile check failed for ${candidateCodec}, falling back to Profile 0.`, err);
    }

    console.warn(`VP9 profile ${candidateCodec} unsupported in this browser; falling back to standard Profile 0.`);
    return { hardwareAcceleration };
};


self.onmessage = async (e) => {
    try {
        const { type } = e.data;

        if (type === 'INIT') {
            const { config, fps: initFps, fileHandle, audioData } = e.data;
            fps = initFps;
                                    currentExportFormat = config.exportFormat || 'mp4';
            applyColorSpaceFix = config.colorSpaceFix !== false;
            
            
            let target;
            if (fileHandle) {
                const writableStream = await fileHandle.createWritable();
                target = new StreamTarget(writableStream);
            } else {
                fallbackTarget = new BufferTarget();
                target = fallbackTarget;
            }

            output = new Output({
                format: currentExportFormat === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat(),
                target: target
            });

            offscreenCanvas = new OffscreenCanvas(config.width, config.height);
            offscreenCtx = offscreenCanvas.getContext('2d', { alpha: false, willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;

            const qualitySettings = config.qualitySettings || {};
            const requestedBitrate = config.videoBitrate || 5_000_000;
            const requestedBitrateMode: 'constant' | 'variable' = config.videoBitrateMode || 'variable';
            const keyframeIntervalSec: number = qualitySettings.keyframeIntervalSec ?? 2;
            const encoderModeMap: Record<string, HardwareAccel> = {
                auto: 'no-preference',
                software: 'prefer-software',
                hardware: 'prefer-hardware',
            };
            const requestedHardwareAccel: HardwareAccel = encoderModeMap[qualitySettings.encoderMode] || 'no-preference';

            const vp9Resolution = currentExportFormat === 'webm'
                ? await resolveVp9EncoderSettings(
                    qualitySettings.vp9Profile,
                    config.width,
                    config.height,
                    requestedBitrate,
                    requestedHardwareAccel,
                    requestedBitrateMode,
                    fps
                )
                : { fullCodecString: undefined, hardwareAcceleration: requestedHardwareAccel };

            videoSource = new CanvasSource(offscreenCanvas, {
                codec: currentExportFormat === 'webm' ? 'vp9' : 'avc',
                bitrate: requestedBitrate,
                bitrateMode: requestedBitrateMode,
                latencyMode: 'quality',
                hardwareAcceleration: vp9Resolution.hardwareAcceleration,
                keyFrameInterval: keyframeIntervalSec,
                ...(vp9Resolution.fullCodecString ? { fullCodecString: vp9Resolution.fullCodecString } : {}),
            });
            output.addVideoTrack(videoSource, { frameRate: fps });

                        const useFlac = (config.bitrate || 0) >= 1000000;
            const audioCodec = currentExportFormat === 'webm' ? 'opus' : (useFlac ? 'pcm-s16' : 'aac');
            
            // AAC (MP4) often caps out at 192kbps in WebCodecs implementations. 
            // Opus (WebM) supports high bitrates like 320kbps perfectly.
            const fallbackBitrate = audioCodec === 'opus' ? 320000 : 192000;
            
            let finalBitrate = config.bitrate || fallbackBitrate;
            if (audioCodec === 'aac' && finalBitrate > 192000) {
                finalBitrate = 192000;
            }
            
            audioSource = new AudioBufferSource({
                codec: audioCodec,
                ...((audioCodec !== 'pcm-s16') && { bitrate: finalBitrate })
            });

            output.addAudioTrack(audioSource);

            await output.start();

            const reconstructedAudioBuffer = new AudioBuffer({
                length: audioData.length,
                numberOfChannels: audioData.numberOfChannels,
                sampleRate: audioData.sampleRate
            });

            for (let i = 0; i < audioData.numberOfChannels; i++) {
                reconstructedAudioBuffer.copyToChannel(audioData.channels[i], i);
            }

            await audioSource.add(reconstructedAudioBuffer as any);

            self.postMessage({ type: 'INIT_DONE' });
        }

        if (type === 'ENCODE_FRAME') {
            const { bitmap, time, keyFrame } = e.data;
            
                        offscreenCtx.clearRect(0, 0, offscreenCanvas.width, offscreenCanvas.height);
                                                if (applyColorSpaceFix) {
                // Apply a mathematical Full-to-Limited range color compression (16-235)
                offscreenCtx.filter = 'brightness(0.982063) contrast(0.87451)';
            }
            offscreenCtx.drawImage(bitmap, 0, 0);
            if (applyColorSpaceFix) {
                offscreenCtx.filter = 'none';
            }
            bitmap.close(); 

            await videoSource.add(time, 1 / fps, { keyFrame });

            self.postMessage({ type: 'FRAME_ENCODED' });
        }

        if (type === 'FINALIZE') {
            await output.finalize();
            
            if (fallbackTarget && fallbackTarget.buffer) {
                self.postMessage({ type: 'DONE', buffer: fallbackTarget.buffer }, { transfer: [fallbackTarget.buffer] });
            } else {
                self.postMessage({ type: 'DONE' });
            }
        }
    } catch (err: any) {
        self.postMessage({ type: 'ERROR', message: err.message || 'Worker Error' });
    }
};










