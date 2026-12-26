"use client";

import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

// When a code is needed, the sign-in page moves to /two-factor itself, without a reload.
export const authClient = createAuthClient({ plugins: [twoFactorClient({ onTwoFactorRedirect() {} })] });
