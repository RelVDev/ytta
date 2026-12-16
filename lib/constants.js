"use strict";

const QUESTION_TYPES = new Set([
  "multiple_choice", "checkbox", "dropdown", "short_answer", "paragraph",
  "linear_scale", "grid_mc", "grid_checkbox", "date", "time"
]);

const HARBOR_MODELS = new Set([
  "deepseek-v4.1-flash-1017",
  "deepseek-v4.1-flash",
  "claude-haiku-5.5",
  "muse-ember",
  "gpt-6-luna",
  "minimax-m3.1-flash",
  "glm-5.3-flash",
  "qwen3.8-flash"
]);

const GEMINI_MODELS = new Set([
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash"
]);

const GROQ_ANSWER_MODELS = new Set([
  "openai/gpt-oss-120b"
]);

const GROQ_OCR_MODELS = new Set([
  "qwen/qwen3.8-27b"
]);

// DeepSeek API resmi (https://api-docs.deepseek.com). Hanya `deepseek-flash` yang menerima gambar;
// `deepseek-v4-pro` teks saja (dokumen Models & Pricing: Vision "Not supported").
const DEEPSEEK_MODELS = new Set([
  "deepseek-flash",
  "deepseek-v4-pro"
]);

const DEEPSEEK_IMAGE_MODELS = new Set(["deepseek-flash"]);

// off = thinking dimatikan (tercepat); low/high = reasoning_effort DeepSeek.
const DEEPSEEK_THINKING_LEVELS = new Set(["off", "low", "high"]);

const ANSWER_PROVIDERS = new Set(["harbor", "groq", "deepseek"]);

const HARBOR_IMAGE_MODELS = new Set(HARBOR_MODELS);

const HARBOR_FILE_MODELS = new Set(["claude-haiku-5.5"]);

// Soal dengan 5 opsi bergambar + 1 gambar soal harus muat; 4 gambar saja memotong opsi terakhir.
const MAX_QUESTION_IMAGES = 6;

const IMAGE_MIME_TYPES = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif"
]);

module.exports = { QUESTION_TYPES, HARBOR_MODELS, GEMINI_MODELS, GROQ_ANSWER_MODELS, GROQ_OCR_MODELS, DEEPSEEK_MODELS, DEEPSEEK_IMAGE_MODELS, DEEPSEEK_THINKING_LEVELS, ANSWER_PROVIDERS, HARBOR_IMAGE_MODELS, HARBOR_FILE_MODELS, IMAGE_MIME_TYPES, MAX_QUESTION_IMAGES };
