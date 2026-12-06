import { FolderTree } from "lucide-react";
import ExplorerPanel from "./ExplorerPanel";
import type { ModuleManifest } from "../../sdk/moduleSdk";

const manifest: ModuleManifest = {
  id: "explorer",
  title: "Explorer",
  description: "Klasör aç, dosya ağacı ve dosya işlemleri",
  icon: FolderTree,
  component: ExplorerPanel,
  width: 280,
  order: 15,
};

export default manifest;
