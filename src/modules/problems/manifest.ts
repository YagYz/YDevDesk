import { AlertTriangle } from "lucide-react";
import ProblemsPanel from "./ProblemsPanel";
import type { ModuleManifest } from "../../sdk/moduleSdk";

const manifest: ModuleManifest = {
  id: "problems",
  title: "Sorunlar",
  description: "Dil sunucusu tanılamaları ve sunucu günlüğü",
  icon: AlertTriangle,
  component: ProblemsPanel,
  width: 340,
  order: 75,
};

export default manifest;
