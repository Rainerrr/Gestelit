/**
 * Transition shim (spec §7 P0): the new shell renders the only bottom bar, so old pages that still render
 * <SalesMobileNav /> get nothing. Deleted in the P0 sweep.
 */
export function SalesMobileNav() {
  return null;
}
