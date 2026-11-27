import { Suspense } from "react";
import CollectionLoading from "../collection-loading";
import CollectionWorkspace from "../collection-workspace";

export default function HistoryPage() {
  return (
    <Suspense fallback={<CollectionLoading />}>
      <CollectionWorkspace initialLocationView="history" />
    </Suspense>
  );
}
