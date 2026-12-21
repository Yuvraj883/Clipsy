import { Suspense } from "react"

import { StyleEditorPage } from "@/components/pages/style-editor"
import { PageSkeleton } from "@/components/ui/page"

export default function Page() {
  // The style id comes from ?id=, which is only known per request.
  return (
    <Suspense fallback={<PageSkeleton cards={3} />}>
      <StyleEditorPage />
    </Suspense>
  )
}
