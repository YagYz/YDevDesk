import { Puzzle } from "lucide-react";
import ExtensionsPanel from "./ExtensionsPanel";
import type { ModuleManifest } from "../../sdk/moduleSdk";

const manifest: ModuleManifest = {
  id: "extensions",
  title: "Eklentiler",
  description: "Dil, grammar, snippet ve tema eklentileri",
  icon: Puzzle,
  component: ExtensionsPanel,
  width: 320,
  order: 70,
};

export default manifest;
