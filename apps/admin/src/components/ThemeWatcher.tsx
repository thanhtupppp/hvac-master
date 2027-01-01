"use client";

import { useEffect } from "react";

export default function ThemeWatcher() {
  useEffect(() => {
    // 1Fix Design System uses Dark Mode by default across Mobile, Web PWA, and Admin
    document.documentElement.classList.add("dark");
  }, []);

  return null;
}
