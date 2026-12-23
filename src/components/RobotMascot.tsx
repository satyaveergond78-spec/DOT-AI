import { useState } from "react";
import { Bot } from "lucide-react";
import { ROBOT_AVATAR_URL } from "../types";

interface RobotMascotProps {
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  animated?: boolean;
  spinning?: boolean;
  className?: string;
  alt?: string;
  showShadow?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<RobotMascotProps["size"]>, string> = {
  xs: "w-7 h-7",
  sm: "w-9 h-9",
  md: "w-28 h-28",
  lg: "w-44 h-44 sm:w-52 sm:h-52",
  xl: "w-52 h-52 sm:w-64 sm:h-64",
};

export function RobotMascot({
  size = "lg",
  animated = false,
  spinning = false,
  className = "",
  alt = "DOT AI robot companion",
  showShadow = false,
}: RobotMascotProps) {
  const [failed, setFailed] = useState(false);

  return (
    <div className={`relative inline-flex flex-col items-center select-none ${className}`}>
      <div
        className={`relative ${SIZE_CLASSES[size]} ${
          spinning ? "animate-nova-robot-spin" : animated ? "animate-nova-float" : ""
        }`}
      >
        {failed ? (
          <div className="w-full h-full rounded-full bg-gradient-to-br from-sky-100 to-sky-300 dark:from-sky-900 dark:to-sky-700 flex items-center justify-center text-sky-600 dark:text-sky-200">
            <Bot className="w-1/2 h-1/2" />
          </div>
        ) : (
          <img
            src={ROBOT_AVATAR_URL}
            alt={alt}
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setFailed(true)}
            className="w-full h-full object-contain drop-shadow-[0_14px_24px_rgba(14,116,184,0.16)] dark:drop-shadow-[0_14px_28px_rgba(56,189,248,0.22)]"
          />
        )}
      </div>
      {showShadow && (
        <div
          aria-hidden="true"
          className="w-24 sm:w-28 h-3 -mt-2 rounded-full bg-sky-500/18 dark:bg-sky-400/20 blur-md"
        />
      )}
    </div>
  );
}
