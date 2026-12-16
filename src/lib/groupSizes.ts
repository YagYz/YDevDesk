/**
 * Grup kapanınca kalan grupların ölçülerini korur.
 *
 * dockview grup silerken `gridview.remove(group, Sizing.Distribute)` çağırır: aynı satır/sütundaki tüm
 * kardeşler eşit ölçüye dağıtılır (ör. sol modül sütunu kapanınca terminal ve sağ modüller eşitlenir).
 * Burada silme dağıtımsız yapılır; boşalan alanı terminal/editör grubu (yoksa komşu grup) alır.
 */

/**
 * Silinen çocuğun alanını kime vereceğini hesaplar.
 * @param sizes silmeden önceki çocuk ölçüleri (splitview ekseninde)
 * @param removed silinen çocuğun indeksi
 * @param center her çocuk için terminal/editör/markdown içeriyor mu
 * @returns silmeden sonraki ölçüler (uzunluk sizes.length - 1)
 */
export function planSizesAfterRemoval(sizes: number[], removed: number, center: boolean[]): number[] {
  if (removed < 0 || removed >= sizes.length || sizes.length < 2) return sizes.filter((_, i) => i !== removed);
  const freed = sizes[removed];
  const rest = sizes.map((s, i) => ({ s, i, c: !!center[i] })).filter((x) => x.i !== removed);
  const byDistance = (a: { i: number }, b: { i: number }) => Math.abs(a.i - removed) - Math.abs(b.i - removed) || a.i - b.i;
  const centers = rest.filter((x) => x.c).sort(byDistance);
  // Merkez yoksa önce soldaki/üstteki komşu, o da yoksa sağdaki/alttaki alır.
  const absorber = centers[0] ?? rest.find((x) => x.i === removed - 1) ?? rest.find((x) => x.i === removed + 1) ?? rest[0];
  return rest.map((x) => (x === absorber ? x.s + freed : x.s));
}

// dockview iç tipleri (public değil): yalnızca kullandığımız alanlar.
interface GridLeaf {
  view: unknown;
}
interface GridBranch {
  children: GridNode[];
  getChildSize(index: number): number;
  resizeChild(index: number, size: number): void;
}
type GridNode = GridLeaf | GridBranch;
interface InternalGridview {
  root: GridNode;
  remove(view: unknown, sizing?: { type: string }): unknown;
}

const isBranch = (n: GridNode): n is GridBranch => Array.isArray((n as GridBranch).children);

function findParent(node: GridNode, view: unknown): { parent: GridBranch; index: number } | null {
  if (!isBranch(node)) return null;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    if (!isBranch(child) && child.view === view) return { parent: node, index: i };
    const deeper = findParent(child, view);
    if (deeper) return deeper;
  }
  return null;
}

function containsCenter(node: GridNode, isCenter: (view: unknown) => boolean): boolean {
  return isBranch(node) ? node.children.some((c) => containsCenter(c, isCenter)) : isCenter(node.view);
}

/**
 * Ana gridview'un `remove` metodunu sarar. dockview iç yapısı değişirse sessizce devre dışı kalır.
 * @param dockApi DockviewApi (iç `component.gridview` alanına erişilir)
 * @param isCenter grup görünümü alanı devralacak (terminal/editör) grup mu
 */
export function installGroupSizePreservation(dockApi: unknown, isCenter: (view: unknown) => boolean): void {
  const grid = (dockApi as { component?: { gridview?: InternalGridview } })?.component?.gridview;
  if (!grid || typeof grid.remove !== "function" || (grid as { __ydPreserve?: boolean }).__ydPreserve) return;
  const original = grid.remove.bind(grid);
  (grid as { __ydPreserve?: boolean }).__ydPreserve = true;

  grid.remove = (view, sizing) => {
    if (sizing?.type !== "distribute") return original(view, sizing);
    let plan: { parent: GridBranch; sizes: number[] } | null = null;
    try {
      const found = findParent(grid.root, view);
      // 2 çocuklu dalda kalan kardeş üst dala taşınır; dockview orada ölçüleri zaten geri yazar.
      if (found && found.parent.children.length > 2) {
        const { parent, index } = found;
        const sizes = parent.children.map((_, i) => parent.getChildSize(i));
        const center = parent.children.map((c) => containsCenter(c, isCenter));
        plan = { parent, sizes: planSizesAfterRemoval(sizes, index, center) };
      }
    } catch {
      plan = null;
    }
    const result = original(view, undefined);
    if (plan) {
      try {
        const { parent, sizes } = plan;
        // Sonuncu hariç hepsini yerleştir; kalan alan kendiliğinden sonuncuya düşer.
        if (parent.children.length === sizes.length) {
          for (let i = 0; i < sizes.length - 1; i++) parent.resizeChild(i, sizes[i]);
        }
      } catch (e) {
        console.warn("Grup ölçüleri korunamadı:", e);
      }
    }
    return result;
  };
}
