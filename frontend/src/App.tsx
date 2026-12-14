import { LazyMotion, domAnimation } from "motion/react";
import { RouterProvider } from "react-router-dom";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/lib/auth";
import { ThemeProvider, useTheme } from "@/lib/theme";
import { router } from "@/router";

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  return <Toaster theme={resolvedTheme} richColors position="bottom-right" closeButton />;
}

export function App() {
  return (
    <ThemeProvider>
      <LazyMotion features={domAnimation} strict>
        <TooltipProvider delayDuration={250} skipDelayDuration={300}>
          <AuthProvider>
            <RouterProvider router={router} />
            <ThemedToaster />
          </AuthProvider>
        </TooltipProvider>
      </LazyMotion>
    </ThemeProvider>
  );
}

export default App;
