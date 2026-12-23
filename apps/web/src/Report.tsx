import { useState } from 'react'
import { Button, Input, Spin, message } from 'antd'
import Markdown from 'react-markdown'
import { create } from 'zustand'
import { api, useAction, useResource } from './api'
import { ErrorNote, WebLink } from './Common'
import { show } from './store'
import s from './App.module.less'

type Draft = { text: string; hash: string }
const useDrafts = create(() => new Map<string, Draft>())

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = true
}

function setDraft(id: string, draft?: Draft) {
  const drafts = new Map(useDrafts.getState())
  if (draft) drafts.set(id, draft)
  else drafts.delete(id)
  useDrafts.setState(drafts, true)
  if (drafts.size) window.addEventListener('beforeunload', warnBeforeUnload)
  else window.removeEventListener('beforeunload', warnBeforeUnload)
}

export function discardDraft(id: string) {
  setDraft(id)
}

export function ReportBody({ markdown }: { markdown: string }) {
  return (
    <div className={s.report}>
      <Markdown
        skipHtml
        disallowedElements={['img']}
        components={{ a: ({ href, children }) => <WebLink url={href}>{children}</WebLink> }}
      >
        {markdown}
      </Markdown>
    </div>
  )
}

export function Report({
  id,
  onSave,
  onVersion,
  onFollow,
}: {
  id: string
  onSave?: () => void
  onVersion?: (id: string) => void
  onFollow?: (id: string) => void
}) {
  const [version, setCurrent] = useState(id)
  const setVersion = (next: string) => {
    setCurrent(next)
    onVersion?.(next)
  }
  const report = useResource(() => api.report(version), version)
  const versions = useResource(api.artifacts, version)
  const draft = useDrafts((drafts) => drafts.get(version))
  const { busy, error, run } = useAction()
  if (report.error)
    return (
      <>
        <ErrorNote error={report.error} />
        <Button onClick={() => show('recovery')}>报告恢复</Button>
      </>
    )
  const file = report.data
  if (!file || file.id !== version) return <Spin />
  const save = () =>
    run(async () => {
      if (!draft) return
      const result = await api.saveReport(file.id, draft.hash, draft.text)
      if (result.conflict) message.warning('报告已变动，双方版本均已保留，可在报告恢复中查看。', 6)
      else message.success('已保存为新版本')
      discardDraft(file.id)
      setVersion(result.report.id)
      onSave?.()
    })
  return (
    <div className={s.stack}>
      <small>
        报告 v{file.version} · 材料 v{file.revision}
        {file.changed && ' · 文件已外部修改'}
        <br />
        {file.path}
      </small>
      {!draft ? (
        <>
          <div className={s.wrap}>
            {versions.data?.items
              .filter((v) => v.jobId === file.jobId && !v.missing)
              .map((v) => (
                <Button
                  key={v.id}
                  size="small"
                  type={v.id === file.id ? 'primary' : 'default'}
                  onClick={() => setVersion(v.id)}
                >
                  版本 {v.version}
                </Button>
              ))}
          </div>
          <ReportBody markdown={file.markdown} />
          <div className={s.wrap}>
            <Button onClick={() => setDraft(file.id, { text: file.markdown, hash: file.hash })}>编辑报告</Button>
            <Button onClick={report.reload}>重新读取文件</Button>
            {onFollow && <Button onClick={() => onFollow(file.id)}>追问</Button>}
            {version !== id && <Button onClick={() => setVersion(id)}>返回原版</Button>}
          </div>
        </>
      ) : (
        <>
          <Input.TextArea
            aria-label="报告正文"
            disabled={busy}
            value={draft.text}
            rows={15}
            onChange={(e) => setDraft(file.id, { ...draft, text: e.target.value })}
          />
          <ErrorNote error={error} />
          <div className={s.row}>
            <Button disabled={!draft.text.trim()} loading={busy} type="primary" onClick={save}>
              保存新版本
            </Button>
            <Button disabled={busy} onClick={() => discardDraft(file.id)}>
              取消编辑
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
