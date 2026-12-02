"use client";

// Point of sale: a full-screen counter. Left: barcode/search, categories and the
// product grid. Right (a bottom bar and sheet on phones): the cart, customer,
// discount, total and Checkout. Checkout opens a drawer; a receipt follows.

import { ArrowLeft, Barcode, CashRegister, Image as ImageIcon, MagnifyingGlass, Minus, Plus, ShoppingCart, Tag, Trash, X } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Can } from "@/components/auth/can";
import { AccessDenied } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";

import { AppSwitch } from "@/components/ui/app-switch";
import { DiscountInput } from "@/components/ui/discount-input";
import { discountInMinor, EMPTY_DISCOUNT, type DiscountValue } from "@/lib/discount";
import { SideSheet } from "@/components/ui/side-sheet";
import { financeApi, formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";
import { lineMinor, majorToMinor, minorToMajor, posApi, posKeys, type PosCatalogueItem, type PosCatalogueVariant, type PosReceipt, type PosSaleBody, type PosSessionSummary } from "@/lib/pos";
import { productsApi } from "@/lib/products";
import { createIdempotencyKey } from "@/lib/utils";
import { submitOrQueue } from "@/lib/offline-submit";
import { useAuthStore } from "@/stores/auth-store";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { MoneyAccount } from "@/types/finance";

import { useContacts, WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { CheckoutSheet } from "./pos-checkout-sheet";
import { ReceiptScreen } from "./pos-receipt";
import { CloseTillSheet, OpenTill } from "./pos-till";

const OUTLET_KEY = "rekordly-pos-outlet";

interface CartLine {
  key: string;
  productId: number;
  variantId: number;
  name: string;
  variantName: string;
  unitMinor: string;
  quantity: string;
  discount: DiscountValue;
  tracksStock: boolean;
  available: string;
  imageUrl: string;
}

function readOutlet(): number | undefined {
  try {
    const raw = window.localStorage.getItem(OUTLET_KEY);
    return raw ? Number(raw) || undefined : undefined;
  } catch {
    return undefined;
  }
}

function saveOutlet(id: number) {
  try {
    window.localStorage.setItem(OUTLET_KEY, String(id));
  } catch {
    /* storage may be blocked; the outlet is asked again next time */
  }
}

function trimQuantity(value: string) {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

function stockLeft(item: PosCatalogueItem): number {
  return item.variants.reduce((sum, v) => sum + Math.max(0, Number(v.available_quantity) || 0), 0);
}

export function PosPage() {
  return (
    <Can permission="sales.create" fallback={<AccessDenied />}>
      <WorkspaceGate businessOnly>{(ws) => <PosContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>
    </Can>
  );
}

function PosContent({ workspaceId, currency }: WorkspaceInfo) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const router = useRouter();
  const [outletId, setOutletId] = useState<number | undefined>(() => (typeof window === "undefined" ? undefined : readOutlet()));
  const [exiting, setExiting] = useState(false);
  const [closing, setClosing] = useState<PosSessionSummary | null>(null);
  const [receipt, setReceipt] = useState<PosReceipt | null>(null);

  const outlets = useQuery({ queryKey: [...moneyKeys.workspace(workspaceId), "outlets"], queryFn: () => financeApi.listOutlets(workspaceId) });
  const accounts = useQuery({ queryKey: moneyKeys.accounts(workspaceId), queryFn: () => moneyApi.listAccounts({ workspaceId }) });

  // Use a remembered outlet if it still exists, otherwise the main one.
  const activeOutlets = (outlets.data ?? []).filter((o) => o.is_active);
  const chosenOutlet = activeOutlets.find((o) => o.id === outletId) ?? activeOutlets.find((o) => o.is_default) ?? activeOutlets[0];

  const session = useQuery({
    queryKey: posKeys.session(workspaceId, chosenOutlet?.id),
    queryFn: () => posApi.currentSession(workspaceId, chosenOutlet?.id),
    enabled: Boolean(chosenOutlet),
  });

  const chooseOutlet = (id: number) => {
    setOutletId(id);
    saveOutlet(id);
  };

  if (outlets.isPending || accounts.isPending || (chosenOutlet && session.isPending)) {
    return <div className="grid h-dvh place-items-center text-[14px] text-muted">Getting the till ready…</div>;
  }
  if (outlets.isError || accounts.isError || session.isError) {
    return (
      <div className="grid h-dvh place-items-center px-4 text-center">
        <div>
          <p className="text-[16px] font-semibold">The till could not load.</p>
          <p className="mt-1 text-[14px] text-muted">Check your connection and try again.</p>
          <div className="mt-4 flex justify-center gap-2">
            <AppButton variant="secondary" label="Back to sales" onPress={() => router.push("/sales")} />
            <AppButton label="Try again" onPress={() => void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) })} />
          </div>
        </div>
      </div>
    );
  }

  const summary = session.data ?? null;
  const cashierName = user?.display_name || "You";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <PosTopBar outletName={summary?.session.outlet_name ?? chosenOutlet?.name ?? ""} cashierName={cashierName} summary={summary} backLabel={receipt ? "Back to point of sale" : "Exit point of sale"}
        onBack={() => {
          if (receipt) setReceipt(null);
          else if (summary) setExiting(true);
          else router.push("/sales");
        }} onCloseTill={() => setClosing(summary)} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!summary ? (
          <OpenTill
            workspaceId={workspaceId}
            currency={currency}
            outlets={outlets.data ?? []}
            accounts={accounts.data ?? []}
            outletId={chosenOutlet?.id}
            onOutletChange={chooseOutlet}
            onOpened={(opened) => {
              chooseOutlet(opened.session.outlet_id);
              queryClient.setQueryData(posKeys.session(workspaceId, opened.session.outlet_id), opened);
            }}
          />
        ) : receipt ? (
          <ReceiptScreen receipt={receipt} onNewSale={() => setReceipt(null)} />
        ) : (
          <Counter workspaceId={workspaceId} summary={summary} accounts={accounts.data ?? []} onSold={setReceipt} />
        )}
      </div>
      <ConfirmDialog isOpen={exiting} onOpenChange={setExiting}
        title="Leave point of sale?" description="Your till will stay open. Any unfinished cart will be cleared."
        confirmLabel="Leave POS" onConfirm={() => router.push("/sales")} />
      {closing ? (
        <CloseTillSheet
          key={closing.session.id}
          workspaceId={workspaceId}
          summary={closing}
          isOpen
          onClose={() => setClosing(null)}
          onClosed={() => {
            queryClient.setQueryData(posKeys.session(workspaceId, closing.session.outlet_id), null);
            setClosing(null);
            setReceipt(null);
            void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
          }}
        />
      ) : null}
    </div>
  );
}

function PosTopBar({ outletName, cashierName, summary, backLabel, onBack, onCloseTill }: { outletName: string; cashierName: string; summary: PosSessionSummary | null; backLabel: string; onBack: () => void; onCloseTill: () => void }) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-separator bg-surface px-3 sm:gap-3 sm:px-4">
      <button type="button" onClick={onBack} aria-label={backLabel} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted hover:bg-surface-secondary hover:text-foreground">
        <ArrowLeft size={18} aria-hidden="true" />
      </button>
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-[11px] font-bold text-primary-foreground">POS</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold">{outletName || "Point of sale"}</p>
        <p className="truncate text-[12px] text-muted">{cashierName}</p>
      </div>
      {summary ? (
        <>
          <span className="hidden items-center gap-1.5 rounded-full bg-primary-soft px-3 py-1 text-[12px] font-semibold text-primary-soft-foreground sm:inline-flex">
            <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
            Till open
          </span>
          <AppButton size="sm" variant="secondary" startContent={<CashRegister />} label="Close till" onPress={onCloseTill} />
        </>
      ) : null}
    </header>
  );
}

function Counter({ workspaceId, summary, accounts, onSold }: { workspaceId: number; summary: PosSessionSummary; accounts: MoneyAccount[]; onSold: (r: PosReceipt) => void }) {
  const { session } = summary;
  const exp = session.currency_exponent;
  const money = useCallback((minor: bigint | string) => formatMinorAmount(minor.toString(), session.currency, exp), [session.currency, exp]);
  const queryClient = useQueryClient();

  const [scanMode, setScanMode] = useState(true);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [collectionId, setCollectionId] = useState<number | undefined>();
  const [pages, setPages] = useState<number[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerKey, setCustomerKey] = useState<string | null>(null);
  const [customerText, setCustomerText] = useState("");
  const [orderDiscount, setOrderDiscount] = useState<DiscountValue>(EMPTY_DISCOUNT);
  const [showDiscount, setShowDiscount] = useState(false);
  const [picking, setPicking] = useState<PosCatalogueItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const saleKey = useRef(createIdempotencyKey("pos"));
  const [saleNumber, setSaleNumber] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Search as you type (not in scan mode, where Enter looks up the code).
  useEffect(() => {
    if (scanMode) return;
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPages([]);
    }, 300);
    return () => clearTimeout(timer);
  }, [scanMode, search]);

  const focusInput = useCallback(() => {
    if (scanMode) window.setTimeout(() => inputRef.current?.focus(), 50);
  }, [scanMode]);

  const collections = useQuery({ queryKey: [...posKeys.all(workspaceId), "collections"], queryFn: () => productsApi.collections(workspaceId) });
  const baseParams = { outlet_id: session.outlet_id, q: query || undefined, collection_id: collectionId };
  const firstPage = useQuery({
    queryKey: posKeys.catalogue(workspaceId, baseParams),
    queryFn: () => posApi.catalogue(workspaceId, baseParams),
  });
  const extraPages = useQuery({
    queryKey: posKeys.catalogue(workspaceId, { ...baseParams, pages }),
    queryFn: () => Promise.all(pages.map((before) => posApi.catalogue(workspaceId, { ...baseParams, before_id: before }))),
    enabled: pages.length > 0,
  });
  const items = useMemo(() => [...(firstPage.data?.items ?? []), ...(extraPages.data ?? []).flatMap((p) => p.items)], [firstPage.data, extraPages.data]);
  const lastPage = pages.length > 0 ? extraPages.data?.at(-1) : firstPage.data;
  const nextBefore = lastPage?.next_before_id ?? null;

  const customers = useContacts(workspaceId, "customers");
  const customerOptions = (customers.data ?? []).map((c) => ({ key: String(c.id), label: c.name, description: c.phone ?? undefined }));

  const addVariant = useCallback(
    (item: PosCatalogueItem, variant: PosCatalogueVariant) => {
      const available = Number(variant.available_quantity) || 0;
      setCart((current) => {
        const key = `${item.product_id}:${variant.id}`;
        const existing = current.find((l) => l.key === key);
        if (existing) {
          const next = Number(existing.quantity) + 1;
          if (item.tracks_stock && next > available) {
            toast.warning(`Only ${variant.available_quantity} of ${item.name} left here.`);
            return current;
          }
          return current.map((l) => (l.key === key ? { ...l, quantity: String(next) } : l));
        }
        if (item.tracks_stock && available < 1) {
          toast.warning(`${item.name} is out of stock here.`);
          return current;
        }
        return [
          ...current,
          {
            key,
            productId: item.product_id,
            variantId: variant.id,
            name: item.name,
            variantName: variant.is_default ? "" : variant.name,
            unitMinor: variant.price_minor,
            quantity: "1",
            discount: EMPTY_DISCOUNT,
            tracksStock: item.tracks_stock,
            available: variant.available_quantity,
            imageUrl: item.image_url,
          },
        ];
      });
      focusInput();
    },
    [focusInput],
  );

  const pickItem = (item: PosCatalogueItem) => {
    if (item.variants.length === 1) addVariant(item, item.variants[0]);
    else setPicking(item);
  };

  const lookupBarcode = async (code: string) => {
    if (!code) return;
    try {
      const found = await posApi.catalogue(workspaceId, { outlet_id: session.outlet_id, barcode: code });
      const item = found.items.find((i) => i.product_id === found.match?.product_id);
      const variant = item?.variants.find((v) => v.id === found.match?.variant_id);
      if (item && variant) addVariant(item, variant);
      else toast.warning(`No product with code ${code}.`);
    } catch (error) {
      toast.danger((error as Error).message);
    }
    setSearch("");
    focusInput();
  };

  const setQty = (key: string, quantity: number) => {
    setCart((current) =>
      current.flatMap((l) => {
        if (l.key !== key) return [l];
        if (quantity <= 0) return [];
        if (l.tracksStock && quantity > (Number(l.available) || 0)) {
          toast.warning(`Only ${trimQuantity(l.available)} of ${l.name} left here.`);
          return [l];
        }
        return [{ ...l, quantity: String(quantity) }];
      }),
    );
  };

  // Display totals; the API works out the real ones.
  const subtotal = cart.reduce((sum, l) => sum + lineMinor(l.quantity, BigInt(l.unitMinor)), BigInt(0));
  const cartLineDiscount = (line: CartLine) => discountInMinor(line.discount, lineMinor(line.quantity, BigInt(line.unitMinor)), exp);
  const lineDiscounts = cart.reduce((sum, line) => sum + cartLineDiscount(line), BigInt(0));
  const discountMinor = discountInMinor(orderDiscount, subtotal > lineDiscounts ? subtotal - lineDiscounts : BigInt(0), exp);
  const total = subtotal - lineDiscounts - discountMinor;
  const itemCount = cart.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);

  const resetSale = () => {
    setCart([]);
    setCustomerKey(null);
    setCustomerText("");
    setOrderDiscount(EMPTY_DISCOUNT);
    setShowDiscount(false);
    setCartOpen(false);
    setCheckingOut(false);
    saleKey.current = createIdempotencyKey("pos");
    setSaleNumber((n) => n + 1);
  };

  const user = useAuthStore((s) => s.user);
  const { active: workspace } = useActiveWorkspace();

  // A cash sale made offline gets a local receipt marked "Pending sync"; the
  // queued sale posts with the same idempotency key once the device is back online.
  const localReceipt = (body: PosSaleBody, tenderedMajor?: string): PosReceipt => {
    const tendered = tenderedMajor ? majorToMinor(tenderedMajor, exp) : BigInt(0);
    return {
      sale_id: 0, session_id: session.id, receipt_number: "Pending sync", sale_status: "pending_sync", pending_sync: true,
      business_name: workspace?.name ?? "", business_address: "", business_phone: "", logo_url: "",
      outlet_name: session.outlet_name ?? "", outlet_address: "", outlet_phone: "",
      cashier_name: user?.display_name ?? "", customer_name: body.customer_name ?? customerOptions.find((o) => o.key === customerKey)?.label ?? "",
      currency: session.currency, currency_exponent: exp, issued_at: new Date().toISOString(),
      lines: cart.map((line) => ({
        description: line.variantName ? `${line.name} (${line.variantName})` : line.name,
        quantity: line.quantity, unit_price_minor: line.unitMinor,
        amount_minor: lineMinor(line.quantity, BigInt(line.unitMinor)).toString(),
      })),
      subtotal_minor: subtotal.toString(), line_discount_minor: lineDiscounts.toString(),
      order_discount_minor: discountMinor.toString(), total_minor: total.toString(),
      payments: body.payments.map((payment) => ({
        method: payment.method, account_name: accounts.find((account) => account.id === payment.money_account_id)?.name ?? "Cash",
        amount_minor: majorToMinor(payment.amount, exp).toString(),
      })),
      cash_tendered_minor: tendered.toString(),
      change_due_minor: (tendered > total ? tendered - total : BigInt(0)).toString(),
    };
  };

  const sell = useMutation({
    mutationFn: async ({ payments, tendered }: { payments: PosSaleBody["payments"]; tendered?: string }) => {
      const customerId = customerKey ? Number(customerKey) : undefined;
      const body: PosSaleBody = {
        session_id: session.id,
        lines: cart.map((l) => ({ product_id: l.productId, variant_id: l.variantId, quantity: l.quantity, discount: l.discount.amount ? minorToMajor(cartLineDiscount(l), exp) : undefined })),
        discount: orderDiscount.amount ? minorToMajor(discountMinor, exp) : undefined,
        customer_id: customerId,
        customer_name: customerId ? undefined : customerText.trim() || undefined,
        payments,
        cash_tendered: tendered,
        idempotency_key: saleKey.current,
      };
      const outcome = await submitOrQueue({
        userId: user?.id, workspace, command: "pos.sale.create",
        payload: JSON.parse(JSON.stringify(body)) as Record<string, unknown>,
        online: () => posApi.createSale(workspaceId, body),
      });
      return outcome.queued ? { receipt: localReceipt(body, tendered) } : outcome.result;
    },
    onSuccess: (result) => {
      resetSale();
      onSold(result.receipt);
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (error: Error) => toast.danger(error.message),
  });

  const cartPanel = (
    <CartPanel
      cart={cart}
      money={money}
      exp={exp}
      currency={session.currency}
      subtotal={subtotal}
      lineDiscounts={lineDiscounts}
      discountMinor={discountMinor}
      total={total}
      itemCount={itemCount}
      orderDiscount={orderDiscount}
      setOrderDiscount={setOrderDiscount}
      showDiscount={showDiscount}
      setShowDiscount={setShowDiscount}
      customerOptions={customerOptions}
      customerKey={customerKey}
      customerText={customerText}
      onCustomer={(key) => {
        setCustomerKey(key);
        const match = customerOptions.find((o) => o.key === key);
        if (match) setCustomerText(match.label);
      }}
      onCustomerText={(text) => {
        setCustomerText(text);
        if (customerKey && customerOptions.find((o) => o.key === customerKey)?.label !== text) setCustomerKey(null);
      }}
      setQty={setQty}
      setLineDiscount={(key, value) => setCart((c) => c.map((l) => (l.key === key ? { ...l, discount: value } : l)))}
      onClear={() => setCart([])}
      onCheckout={() => {
        setCartOpen(false);
        setCheckingOut(true);
      }}
    />
  );

  return (
    <div className="flex h-full min-h-0">
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 space-y-3 px-4 pt-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[22px] font-bold tracking-[-0.02em]">Point of sale</h1>
            <div className="rounded-xl border border-border bg-surface px-3 py-1.5">
              <AppSwitch
                label="Scan barcode"
                isSelected={scanMode}
                onChange={(on) => {
                  setScanMode(on);
                  setSearch("");
                  setQuery("");
                  if (on) window.setTimeout(() => inputRef.current?.focus(), 50);
                }}
              />
            </div>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (scanMode) void lookupBarcode(search.trim());
              else {
                setQuery(search.trim());
                setPages([]);
              }
            }}
            className="flex h-12 items-center gap-2 rounded-2xl border border-border bg-surface px-4 focus-within:border-primary"
          >
            {scanMode ? <Barcode size={20} className="shrink-0 text-muted" aria-hidden="true" /> : <MagnifyingGlass size={20} className="shrink-0 text-muted" aria-hidden="true" />}
            <input
              ref={inputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
              inputMode={scanMode ? "none" : "search"}
              aria-label={scanMode ? "Scan or type a barcode" : "Search products by name or SKU"}
              placeholder={scanMode ? "Scan or type a barcode, then Enter" : "Search products by name or SKU"}
              className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted"
            />
            {search ? (
              <button type="button" aria-label="Clear" onClick={() => { setSearch(""); setQuery(""); focusInput(); }} className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-secondary">
                <X size={14} aria-hidden="true" />
              </button>
            ) : null}
          </form>
          {(collections.data ?? []).length > 0 ? (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-none sm:-mx-6 sm:px-6" role="tablist" aria-label="Categories">
              {[{ id: undefined as number | undefined, name: "All" }, ...(collections.data ?? []).map((c) => ({ id: c.id as number | undefined, name: c.name }))].map((c) => {
                const active = collectionId === c.id;
                return (
                  <button
                    key={c.id ?? "all"}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setCollectionId(c.id);
                      setPages([]);
                    }}
                    className={`h-9 shrink-0 cursor-pointer whitespace-nowrap rounded-full px-4 text-[13px] font-medium transition-colors ${active ? "bg-foreground text-background" : "bg-surface text-muted hover:text-foreground"}`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-28 sm:px-6 lg:pb-6">
          {firstPage.isPending ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {Array.from({ length: 8 }).map((_, i) => <div key={i} className="aspect-[4/5] animate-pulse rounded-2xl bg-surface" />)}
            </div>
          ) : items.length === 0 ? (
            <div className="grid place-items-center py-16 text-center">
              <Tag size={32} className="text-muted" aria-hidden="true" />
              <p className="mt-2 text-[15px] font-semibold">No products found</p>
              <p className="text-[13px] text-muted">{query ? "Try another name or SKU." : "Add products in Products to sell them here."}</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                {items.map((item) => (
                  <ProductCard key={item.product_id} item={item} money={money} onPick={() => pickItem(item)} />
                ))}
              </div>
              {nextBefore ? (
                <div className="mt-4 flex justify-center">
                  <AppButton variant="secondary" label="Show more" isLoading={extraPages.isFetching} onPress={() => setPages((p) => [...p, nextBefore])} />
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>

      <aside className="hidden w-[380px] shrink-0 flex-col border-l border-separator bg-surface lg:flex xl:w-[420px]">{cartPanel}</aside>

      {/* Phones and tablets: the cart is a bar that opens a sheet. */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-separator bg-surface px-4 py-3 lg:hidden">
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="flex h-14 w-full cursor-pointer items-center justify-between gap-3 rounded-2xl bg-primary px-4 text-primary-foreground"
        >
          <span className="flex min-w-0 items-center gap-2 text-[15px] font-semibold">
            <ShoppingCart size={20} weight="fill" aria-hidden="true" />
            Cart{itemCount > 0 ? ` · ${itemCount}` : ""}
          </span>
          <span className="tabular truncate text-[16px] font-bold">{money(total > BigInt(0) ? total : BigInt(0))}</span>
        </button>
      </div>
      <SideSheet isOpen={cartOpen} onClose={() => setCartOpen(false)} title="Cart">
        <div className="-mx-5 -my-5 flex min-h-[60dvh] flex-col">{cartPanel}</div>
      </SideSheet>

      <VariantPicker item={picking} money={money} onClose={() => setPicking(null)} onPick={(variant) => { if (picking) addVariant(picking, variant); setPicking(null); }} />

      <CheckoutSheet
        key={saleNumber}
        isOpen={checkingOut}
        onClose={() => {
          setCheckingOut(false);
          focusInput();
        }}
        totalMinor={total}
        currency={session.currency}
        exponent={exp}
        accounts={accounts}
        cashAccountId={session.cash_account_id}
        isPending={sell.isPending}
        onConfirm={(payments, tendered) => sell.mutate({ payments, tendered })}
        itemCount={itemCount}
        subtotalMinor={subtotal}
        discountMinor={lineDiscounts + discountMinor}
        customerOptions={customerOptions}
        customerKey={customerKey}
        customerText={customerText}
        onCustomer={setCustomerKey}
        onCustomerText={setCustomerText}
      />
    </div>
  );
}

function ProductCard({ item, money, onPick }: { item: PosCatalogueItem; money: (m: bigint | string) => string; onPick: () => void }) {
  const prices = item.variants.map((v) => BigInt(v.price_minor));
  const low = prices.reduce((a, b) => (b < a ? b : a), prices[0] ?? BigInt(0));
  const high = prices.reduce((a, b) => (b > a ? b : a), prices[0] ?? BigInt(0));
  const left = stockLeft(item);
  const out = item.tracks_stock && left <= 0;
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={out}
      className="group flex min-w-0 cursor-pointer flex-col rounded-xl bg-surface p-2 text-left shadow-sm transition-shadow hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div className="relative h-20 w-full overflow-hidden rounded-lg sm:h-24 bg-surface-secondary">
        {item.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- product images come from any host
          <img src={item.image_url} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <span className="grid size-full place-items-center text-muted">
            <ImageIcon size={32} aria-hidden="true" />
          </span>
        )}
        {item.tracks_stock ? (
          <span className={`absolute top-2 right-2 rounded-md px-1.5 py-0.5 text-[11px] font-bold shadow-sm ${out ? "bg-danger text-white" : "bg-white text-black"}`}>
            {out ? "Out of stock" : `${trimQuantity(String(left))} left`}
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 w-full truncate text-[13px] font-semibold">{item.name}</p>
      <p className="tabular w-full truncate text-[12px] text-muted">
        {money(low)}
        {high > low ? ` – ${money(high)}` : ""}
      </p>
      {item.has_options ? <p className="text-[11px] text-muted">{item.variants.length} options</p> : null}
    </button>
  );
}

function VariantPicker({ item, money, onClose, onPick }: { item: PosCatalogueItem | null; money: (m: bigint | string) => string; onClose: () => void; onPick: (v: PosCatalogueVariant) => void }) {
  if (!item) return null;
  return (
    <SideSheet isOpen onClose={onClose} title={item.name} description="Choose an option">
      <div className="grid gap-2">
        {item.variants.map((v) => {
          const out = item.tracks_stock && (Number(v.available_quantity) || 0) <= 0;
          return (
            <button
              key={v.id}
              type="button"
              disabled={out}
              onClick={() => onPick(v)}
              className="flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border px-4 py-3 text-left hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-semibold">{v.name}</span>
                {item.tracks_stock ? <span className="block text-[12px] text-muted">{out ? "Out of stock" : `${trimQuantity(v.available_quantity)} left`}</span> : null}
              </span>
              <span className="tabular shrink-0 text-[15px] font-bold">{money(v.price_minor)}</span>
            </button>
          );
        })}
      </div>
    </SideSheet>
  );
}

function CartPanel(props: {
  cart: CartLine[];
  money: (m: bigint | string) => string;
  exp: number;
  currency: string;
  subtotal: bigint;
  lineDiscounts: bigint;
  discountMinor: bigint;
  total: bigint;
  itemCount: number;
  orderDiscount: DiscountValue;
  setOrderDiscount: (v: DiscountValue) => void;
  showDiscount: boolean;
  setShowDiscount: (v: boolean) => void;
  customerOptions: { key: string; label: string; description?: string }[];
  customerKey: string | null;
  customerText: string;
  onCustomer: (key: string | null) => void;
  onCustomerText: (text: string) => void;
  setQty: (key: string, qty: number) => void;
  setLineDiscount: (key: string, value: DiscountValue) => void;
  onClear: () => void;
  onCheckout: () => void;
}) {
  const { cart, money, exp, currency, total } = props;
  const [discountLine, setDiscountLine] = useState<string | null>(null);
  const [orderEditing, setOrderEditing] = useState(false);
  const orderBase = props.subtotal > props.lineDiscounts ? props.subtotal - props.lineDiscounts : BigInt(0);
  const discount = props.lineDiscounts + props.discountMinor;
  const invalid = cart.length > 0 && (total <= BigInt(0) || cart.some((line) => {
    const gross = lineMinor(line.quantity, BigInt(line.unitMinor));
    return discountInMinor(line.discount, gross, exp) > gross;
  }));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-4 pb-3">
        <p className="text-[18px] font-bold">Cart {props.itemCount > 0 ? <span className="text-muted">· {props.itemCount}</span> : null}</p>
        {cart.length > 0 ? <AppButton size="sm" variant="secondary" label="Clear cart" onPress={props.onClear} /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5">
        {cart.length === 0 ? (
          <div className="grid place-items-center py-12 text-center text-muted">
            <ShoppingCart size={32} aria-hidden="true" />
            <p className="mt-2 text-[14px]">Scan or tap a product to add it.</p>
          </div>
        ) : (
          <ul className="divide-y divide-separator">
            {cart.map((line) => {
              const gross = lineMinor(line.quantity, BigInt(line.unitMinor));
              const lineDiscount = discountInMinor(line.discount, gross, exp);
              const lineTotal = gross - lineDiscount;
              const qty = Number(line.quantity) || 0;
              return (
                <li key={line.key} className="py-3">
                  <div className="flex items-start gap-3">
                    <div className="size-12 shrink-0 overflow-hidden rounded-lg bg-surface-secondary">
                      {line.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- product images come from any host
                        <img src={line.imageUrl} alt="" className="size-full object-cover" />
                      ) : (
                        <span className="grid size-full place-items-center text-muted"><ImageIcon size={18} aria-hidden="true" /></span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold">{line.name}</p>
                      {line.variantName ? <p className="truncate text-[12px] text-muted">{line.variantName}</p> : null}
                      <p className="tabular text-[13px] text-muted">{money(line.unitMinor)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" aria-label={qty <= 1 ? `Remove ${line.name}` : `One less ${line.name}`} onClick={() => props.setQty(line.key, qty - 1)} className={`grid size-8 cursor-pointer place-items-center rounded-lg border border-border ${qty <= 1 ? "text-danger hover:bg-danger-soft" : "text-muted hover:text-foreground"}`}>
                        {qty <= 1 ? <Trash size={14} aria-hidden="true" /> : <Minus size={14} aria-hidden="true" />}
                      </button>
                      <span className="tabular w-8 text-center text-[14px] font-semibold">{trimQuantity(line.quantity)}</span>
                      <button type="button" aria-label={`One more ${line.name}`} onClick={() => props.setQty(line.key, qty + 1)} className="grid size-8 cursor-pointer place-items-center rounded-lg bg-primary text-primary-foreground">
                        <Plus size={14} weight="bold" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2 pl-15">
                    <button type="button" onClick={() => setDiscountLine(line.key)} className="cursor-pointer text-[12px] font-medium text-primary">
                      {line.discount.amount ? `Discount ${money(lineDiscount)}` : "Add discount"}
                    </button>
                    <span className="tabular text-[14px] font-semibold">{money(lineTotal)}</span>
                  </div>
                  {discountLine === line.key ? (
                    <div className="mt-2 flex items-center gap-2 pl-15">
                      <DiscountInput baseMinor={gross} aria-label={`Discount on ${line.name}`} size="sm" containerClassName="flex-1" value={line.discount} onValueChange={(v) => props.setLineDiscount(line.key, v)} currency={currency} exponent={exp} placeholder="0.00" autoFocus />
                      <AppButton size="sm" label="Done" isDisabled={lineDiscount > gross} onPress={() => setDiscountLine(null)} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="shrink-0 space-y-3 border-t border-separator px-5 pt-3 pb-5">
        {props.showDiscount && orderEditing ? (
          <div className="flex items-center gap-2">
            <DiscountInput baseMinor={orderBase} aria-label="Discount on the order" size="sm" containerClassName="flex-1" value={props.orderDiscount} onValueChange={props.setOrderDiscount} currency={currency} exponent={exp} placeholder="Discount on the order" autoFocus />
            <AppButton size="sm" label="Done" isDisabled={props.discountMinor > orderBase} onPress={() => { setOrderEditing(false); if (props.discountMinor <= BigInt(0)) props.setShowDiscount(false); }} />
            <button type="button" aria-label="Remove discount" onClick={() => { props.setOrderDiscount(EMPTY_DISCOUNT); props.setShowDiscount(false); setOrderEditing(false); }} className="grid size-9 cursor-pointer place-items-center rounded-full text-danger hover:bg-danger-soft">
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ) : props.showDiscount && props.discountMinor > BigInt(0) ? (
          <div className="flex h-12 items-center justify-between gap-2 rounded-2xl bg-primary-soft px-4 text-[14px] text-primary-soft-foreground">
            <span className="font-semibold">Order discount <span className="tabular">−{money(props.discountMinor)}</span></span>
            <span className="flex items-center gap-3">
              <button type="button" onClick={() => setOrderEditing(true)} className="cursor-pointer font-semibold hover:underline">Edit</button>
              <button type="button" aria-label="Remove discount" onClick={() => { props.setOrderDiscount(EMPTY_DISCOUNT); props.setShowDiscount(false); }} className="grid size-7 cursor-pointer place-items-center rounded-full text-danger hover:bg-danger-soft">
                <X size={13} aria-hidden="true" />
              </button>
            </span>
          </div>
        ) : (
          <button type="button" onClick={() => { props.setShowDiscount(true); setOrderEditing(true); }} disabled={cart.length === 0} className="flex h-12 w-full cursor-pointer items-center gap-2 rounded-2xl bg-primary-soft px-4 text-[14px] font-semibold text-primary-soft-foreground disabled:cursor-not-allowed disabled:opacity-50">
            <Plus size={16} weight="bold" aria-hidden="true" />
            Add discount
          </button>
        )}
        <div className="rounded-2xl bg-surface-secondary px-4 py-3">
          {discount > BigInt(0) ? (
            <>
              <div className="flex justify-between text-[13px] text-muted"><span>Subtotal</span><span className="tabular">{money(props.subtotal)}</span></div>
              <div className="flex justify-between text-[13px] text-muted"><span>Discount</span><span className="tabular">-{money(discount)}</span></div>
            </>
          ) : null}
          <div className="flex items-center justify-between">
            <span className="text-[15px] font-semibold">Total</span>
            <span className="tabular text-[24px] font-bold tracking-[-0.02em]">{money(total > BigInt(0) ? total : BigInt(0))}</span>
          </div>
        </div>
        {invalid ? <p className="text-[13px] text-danger">Check the discounts. No item can be discounted below zero and checkout needs a positive total.</p> : null}
        <AppButton size="lg" className="h-14 w-full text-[17px]" label="Checkout" isDisabled={cart.length === 0 || invalid} onPress={props.onCheckout} />
      </div>
    </div>
  );
}
