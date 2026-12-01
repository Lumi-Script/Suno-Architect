import React, { useState } from 'react';
import {
    EncoderMode,
    FadeCurve,
    TextEdgeContrast,
    VisualizerQualitySettings,
    Vp9Profile,
} from '../../../types';
import { DEFAULT_QUALITY_SETTINGS } from '../hooks/useVisualizer';

interface QualitySettingsPanelProps {
    qualitySettings: VisualizerQualitySettings;
    onChange: (next: VisualizerQualitySettings) => void;
    onReset: () => void;
    exportFormat: 'mp4' | 'webm';
}

const QualitySettingsPanel: React.FC<QualitySettingsPanelProps> = ({
    qualitySettings,
    onChange,
    onReset,
    exportFormat,
}) => {
    const [isExpanded, setIsExpanded] = useState(false);

    const update = <K extends keyof VisualizerQualitySettings>(
        key: K,
        value: VisualizerQualitySettings[K]
    ) => {
        onChange({ ...qualitySettings, [key]: value });
    };

    const applyMaxQualityPreset = () => {
        onChange({
            vp9Profile: '10bit444',
            encoderMode: 'software',
            keyframeIntervalSec: 0.5,
            fadeCurve: 'smoothstep',
            crispTextScaling: true,
            textEdgeContrast: 'subtle',
            timeNormalizedScroll: true,
        });
    };

    const activeEnhancementCount = [
        exportFormat === 'webm' && qualitySettings.vp9Profile !== 'standard',
        qualitySettings.encoderMode === 'software',
        qualitySettings.keyframeIntervalSec < 2,
        qualitySettings.fadeCurve === 'smoothstep',
        qualitySettings.crispTextScaling,
        qualitySettings.textEdgeContrast !== 'none',
        qualitySettings.timeNormalizedScroll,
    ].filter(Boolean).length;

    const isDefault =
        qualitySettings.vp9Profile === DEFAULT_QUALITY_SETTINGS.vp9Profile &&
        qualitySettings.encoderMode === DEFAULT_QUALITY_SETTINGS.encoderMode &&
        qualitySettings.keyframeIntervalSec === DEFAULT_QUALITY_SETTINGS.keyframeIntervalSec &&
        qualitySettings.fadeCurve === DEFAULT_QUALITY_SETTINGS.fadeCurve &&
        qualitySettings.crispTextScaling === DEFAULT_QUALITY_SETTINGS.crispTextScaling &&
        qualitySettings.textEdgeContrast === DEFAULT_QUALITY_SETTINGS.textEdgeContrast &&
        qualitySettings.timeNormalizedScroll === DEFAULT_QUALITY_SETTINGS.timeNormalizedScroll;

    return (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 mt-4">
            <div
                className={`flex items-center justify-between cursor-pointer ${isExpanded ? 'mb-3' : ''}`}
                onClick={() => setIsExpanded(!isExpanded)}
            >
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                    <span>Encoding &amp; Render Quality</span>
                    <span className="bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded text-[10px]">
                        {activeEnhancementCount} active
                    </span>
                </h3>
                <button type="button" className="text-slate-500 hover:text-slate-300">
                    {isExpanded ? '▼' : '▶'}
                </button>
            </div>

            {isExpanded && (
                <div className="space-y-4 animate-in fade-in slide-in-from-top-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                        <span className="text-[11px] text-slate-400">
                            Reduce fade blur, 4:2:0 chroma smear, and compression ghosting.
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={applyMaxQualityPreset}
                                className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-2.5 py-1 rounded transition-colors"
                            >
                                Max Quality Preset
                            </button>
                            {!isDefault && (
                                <button
                                    type="button"
                                    onClick={onReset}
                                    className="text-xs text-purple-400 hover:text-purple-300 px-2 py-1"
                                >
                                    Reset
                                </button>
                            )}
                        </div>
                    </div>

                    {/* 1. Encoder & Codec Options */}
                    <div>
                        <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
                            Encoder &amp; Codec
                        </h4>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div>
                                <label className="text-[10px] text-slate-500 block mb-1 flex justify-between">
                                    <span>VP9 Profile (WebM)</span>
                                    <span title="10-bit and 4:4:4 profiles prevent 4:2:0 chroma smear and fade banding in WebM exports (falls back to Profile 0 if unsupported).">
                                        ?
                                    </span>
                                </label>
                                <select
                                    value={qualitySettings.vp9Profile}
                                    disabled={exportFormat !== 'webm'}
                                    onChange={(e) => update('vp9Profile', e.target.value as Vp9Profile)}
                                    className="w-full bg-slate-800 border border-slate-700 rounded p-1.5 text-xs text-slate-200 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    <option value="standard">8-bit 4:2:0 (Standard)</option>
                                    <option value="10bit">10-bit 4:2:0 (Less Banding)</option>
                                    <option value="444">8-bit 4:4:4 (Sharp Text)</option>
                                    <option value="10bit444">10-bit 4:4:4 (Best WebM)</option>
                                </select>
                                {exportFormat !== 'webm' && (
                                    <span className="text-[10px] text-slate-500 mt-1 block">
                                        Switch Export Format to WebM to enable.
                                    </span>
                                )}
                            </div>

                            <div>
                                <label className="text-[10px] text-slate-500 block mb-1 flex justify-between">
                                    <span>Encoder Mode</span>
                                    <span title="Software encoding is slower than hardware but avoids aggressive deblocking blur on low-contrast fading text.">
                                        ?
                                    </span>
                                </label>
                                <select
                                    value={qualitySettings.encoderMode}
                                    onChange={(e) => update('encoderMode', e.target.value as EncoderMode)}
                                    className="w-full bg-slate-800 border border-slate-700 rounded p-1.5 text-xs text-slate-200"
                                >
                                    <option value="auto">Auto (Browser Default)</option>
                                    <option value="software">Software (Sharper Fades)</option>
                                    <option value="hardware">Hardware (Faster)</option>
                                </select>
                            </div>

                            <div>
                                <label className="text-[10px] text-slate-500 block mb-1 flex justify-between">
                                    <span>Keyframe Interval</span>
                                    <span title="Shorter keyframe intervals reset inter-frame quantization drift faster during long lyric fades.">
                                        ?
                                    </span>
                                </label>
                                <select
                                    value={qualitySettings.keyframeIntervalSec}
                                    onChange={(e) => update('keyframeIntervalSec', Number(e.target.value))}
                                    className="w-full bg-slate-800 border border-slate-700 rounded p-1.5 text-xs text-slate-200"
                                >
                                    <option value={2}>2.0s (Default)</option>
                                    <option value={1}>1.0s (Sharper Fades)</option>
                                    <option value={0.5}>0.5s (Max Precision)</option>
                                </select>
                            </div>
                        </div>
                    </div>

                    {/* 2. Renderer Options */}
                    <div className="pt-3 border-t border-slate-800">
                        <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
                            Lyric Fade &amp; Text Rendering
                        </h4>
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                            <div>
                                <label className="text-[10px] text-slate-500 block mb-1 flex justify-between">
                                    <span>Fade Curve</span>
                                    <span title="Clean Smoothstep eases opacity down to 0 and skips sub-2% alpha pixels so encoders don't smear faint ghosts.">
                                        ?
                                    </span>
                                </label>
                                <select
                                    value={qualitySettings.fadeCurve}
                                    onChange={(e) => update('fadeCurve', e.target.value as FadeCurve)}
                                    className="w-full bg-slate-800 border border-slate-700 rounded p-1.5 text-xs text-slate-200"
                                >
                                    <option value="smoothstep">Clean Smoothstep (No Ghost)</option>
                                    <option value="classic">Classic (Linear, 0.1 floor)</option>
                                </select>
                            </div>

                            <div>
                                <label className="text-[10px] text-slate-500 block mb-1 flex justify-between">
                                    <span>Text Edge Contrast</span>
                                    <span title="Adds a subtle dark outline behind fading text so encoder deblocking doesn't blend thin strokes into the background.">
                                        ?
                                    </span>
                                </label>
                                <select
                                    value={qualitySettings.textEdgeContrast}
                                    onChange={(e) => update('textEdgeContrast', e.target.value as TextEdgeContrast)}
                                    className="w-full bg-slate-800 border border-slate-700 rounded p-1.5 text-xs text-slate-200"
                                >
                                    <option value="none">None</option>
                                    <option value="subtle">Subtle Dark Outline</option>
                                    <option value="strong">Strong Dark Outline</option>
                                </select>
                            </div>

                            <div>
                                <label className="text-[10px] text-slate-500 block mb-1 flex justify-between">
                                    <span>Crisp Text Scaling</span>
                                    <span title="Rasterizes text at a fixed font size and scales smoothly via canvas transform to avoid per-frame glyph hinting wobble.">
                                        ?
                                    </span>
                                </label>
                                <div className="flex items-center h-[34px]">
                                    <label className="relative inline-flex items-center cursor-pointer">
                                        <input
                                            type="checkbox"
                                            className="sr-only peer"
                                            checked={qualitySettings.crispTextScaling}
                                            onChange={(e) => update('crispTextScaling', e.target.checked)}
                                        />
                                        <div className="w-9 h-5 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-600"></div>
                                        <span className="ml-2 text-xs text-slate-300">
                                            {qualitySettings.crispTextScaling ? 'ON' : 'OFF'}
                                        </span>
                                    </label>
                                </div>
                            </div>

                            <div>
                                <label className="text-[10px] text-slate-500 block mb-1 flex justify-between">
                                    <span>Time-Normalized Scroll</span>
                                    <span title="Normalizes scroll damping by frame delta so 30 FPS and 60 FPS exports match live preview speed.">
                                        ?
                                    </span>
                                </label>
                                <div className="flex items-center h-[34px]">
                                    <label className="relative inline-flex items-center cursor-pointer">
                                        <input
                                            type="checkbox"
                                            className="sr-only peer"
                                            checked={qualitySettings.timeNormalizedScroll}
                                            onChange={(e) => update('timeNormalizedScroll', e.target.checked)}
                                        />
                                        <div className="w-9 h-5 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-600"></div>
                                        <span className="ml-2 text-xs text-slate-300">
                                            {qualitySettings.timeNormalizedScroll ? 'ON' : 'OFF'}
                                        </span>
                                    </label>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default QualitySettingsPanel;
