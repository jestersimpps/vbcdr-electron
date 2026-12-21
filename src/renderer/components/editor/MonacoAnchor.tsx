import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '@/stores/project-store'
import { loader } from '@monaco-editor/react'
import type { editor } from 'monaco-editor'
import { registerMonacoThemes } from '@/config/monaco-theme-registry'
import { applyDiagnosticsOptions } from '@/services/monaco-diagnostics'

export function MonacoAnchor(): React.ReactElement {
  // Start loading Monaco with the first workspace and keep the anchor alive
  // across project switches, including a return to the dashboard.
  const needed = useProjectStore((s) => !!s.activeProjectId || s.claudePageActive)
  const [started, setStarted] = useState(needed)
  useEffect(() => { if (needed) setStarted(true) }, [needed])
  const hostRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null)

  useEffect(() => {
    if (!started) return
    let cancelled = false
    const init = loader.init()
    init
      .then((monaco) => {
        if (cancelled || !hostRef.current || editorRef.current) return
        registerMonacoThemes(monaco)
        applyDiagnosticsOptions(monaco)

        editorRef.current = monaco.editor.create(hostRef.current, {
          value: '',
          language: 'plaintext',
          automaticLayout: false,
          readOnly: true,
          minimap: { enabled: false },
          lineNumbers: 'off',
          glyphMargin: false,
          folding: false,
          renderLineHighlight: 'none'
        })
      })
      .catch((err) => {
        if (err?.type !== 'cancelation') console.error('MonacoAnchor init error:', err)
      })
    return () => {
      cancelled = true
    }
  }, [started])

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        width: 1,
        height: 1,
        left: -9999,
        top: -9999,
        pointerEvents: 'none',
        opacity: 0,
        overflow: 'hidden'
      }}
    />
  )
}
