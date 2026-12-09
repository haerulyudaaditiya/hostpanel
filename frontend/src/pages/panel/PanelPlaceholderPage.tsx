import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

interface PanelPlaceholderPageProps {
  title: string;
  description: string;
}

export function PanelPlaceholderPage({ title, description }: PanelPlaceholderPageProps) {
  return (
    <div className="rounded-md border border-border-hairline bg-surface p-6">
      <h1 className="text-lg font-semibold tracking-tight text-text-primary">{title}</h1>
      <p className="mt-1 text-sm text-text-secondary">{description}</p>
      <div className="mt-4">
        <Link to="/panel">
          <Button type="button" variant="secondary" size="sm">
            Back to Overview
          </Button>
        </Link>
      </div>
    </div>
  );
}
