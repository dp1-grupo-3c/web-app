import type { Metadata } from "next";
import { Suspense } from "react";
import { OrderEntryScreen } from "@/components/screens/OrderEntryScreen";
import { ScreenFallback } from "@/components/screens/shared";

export const metadata: Metadata = { title: "Registro de pedidos" };

export default function OrderEntryPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <OrderEntryScreen />
    </Suspense>
  );
}
