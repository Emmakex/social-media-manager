// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Only exact provider-confirmed pending states permit another read.
// These limits do not permit retrying any registration, upload or post.
export const MAX_IMAGE_READINESS_CHECKS=3;
export const IMAGE_READINESS_INTERVAL_MS=2000;
