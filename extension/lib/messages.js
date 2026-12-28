// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
/** Translate interface labels using the browser locale. */
globalThis.previewMessage = key => chrome.i18n.getMessage(key) || key;
