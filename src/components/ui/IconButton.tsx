import React from "react";

interface IconButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
}

export const IconButton: React.FC<IconButtonProps> = ({
  active,
  className = "",
  children,
  ...props
}) => {
  return (
    <button
      type="button"
      className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-xs transition-colors disabled:opacity-35 ${
        active
          ? "bg-[#ECEAE4] text-[#37352F] dark:bg-[#2C2C2C] dark:text-[#E0DFDC]"
          : "text-[#787774] hover:bg-[#EFECE6] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#2C2C2C] dark:hover:text-[#E0DFDC]"
      } ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};
