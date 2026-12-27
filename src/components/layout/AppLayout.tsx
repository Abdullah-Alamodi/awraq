import React, { useEffect } from "react";
import { TopNavbar } from "./TopNavbar";
import { LeftSidebar } from "./LeftSidebar";
import { RightSidebar } from "./RightSidebar";
import { PDFViewer } from "../pdf/PDFViewer";
import { TagManagerModal } from "../ui/TagManagerModal";
import { useAppStore } from "../../store/useAppStore";
import { useLibraryStore } from "../../store/useLibraryStore";

/**
 * 3-Pane Notion-Style Research Layout with dynamic Bilingual (AR/EN) & RTL/LTR flipping,
 * Dark/Light eye-relief theme support, and smooth collapsible sidebars.
 */
export const AppLayout: React.FC = () => {
  const language = useAppStore((s) => s.language);
  const isRTL = useAppStore((s) => s.isRTL);
  const theme = useAppStore((s) => s.theme);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const statusBanner = useAppStore((s) => s.statusBanner);

  const initializeLibrary = useLibraryStore((s) => s.initializeLibrary);

  useEffect(() => {
    document.documentElement.dir = isRTL ? "rtl" : "ltr";
    document.documentElement.lang = language;
  }, [isRTL, language]);

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [theme]);

  useEffect(() => {
    initializeLibrary();
  }, [initializeLibrary]);

  return (
    <div
      dir={isRTL ? "rtl" : "ltr"}
      className={`flex h-screen w-screen flex-col overflow-hidden bg-[#F2F1EE] text-[#37352F] transition-colors duration-200 dark:bg-[#191919] dark:text-[#D4D4D4] ${
        isRTL ? "font-arabic" : "font-sans"
      }`}
    >
      <TopNavbar />

      {statusBanner && (
        <div className="border-b border-[#E0DDD6] bg-[#ECEAE4] px-4 py-1.5 text-center text-xs font-medium text-[#37352F] transition-all dark:border-[#383838] dark:bg-[#2A2A2A] dark:text-[#D4D4D4]">
          {statusBanner}
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        {/* Animated Left Sidebar Wrapper (Papers & Table of Contents) */}
        <div
          aria-hidden={!leftSidebarOpen}
          className={`relative shrink-0 overflow-hidden transition-[width,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            leftSidebarOpen
              ? "w-60 opacity-100"
              : "w-0 opacity-0 pointer-events-none"
          }`}
        >
          <div
            className={`h-full w-60 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              leftSidebarOpen
                ? "translate-x-0"
                : isRTL
                  ? "translate-x-8"
                  : "-translate-x-8"
            }`}
          >
            <LeftSidebar />
          </div>
        </div>

        {/* Center PDF Reading Canvas */}
        <PDFViewer />

        {/* Animated Right Sidebar Wrapper (Comments & Exporter) */}
        <div
          aria-hidden={!rightSidebarOpen}
          className={`relative shrink-0 overflow-hidden transition-[width,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            rightSidebarOpen
              ? "w-[300px] opacity-100"
              : "w-0 opacity-0 pointer-events-none"
          }`}
        >
          <div
            className={`h-full w-[300px] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              rightSidebarOpen
                ? "translate-x-0"
                : isRTL
                  ? "-translate-x-8"
                  : "translate-x-8"
            }`}
          >
            <RightSidebar />
          </div>
        </div>
      </div>

      <TagManagerModal />
    </div>
  );
};
