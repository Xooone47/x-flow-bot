import { useState } from 'react'
import { Button, Input, Spin, message } from 'antd'
import Markdown from 'react-markdown'
import { api, useAction, useResource } from './api'
import { ErrorNote, WebLink } from './Common'
import { show } from './store'
import s from './App.module.less'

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
  onFollow,
}: {
  id: string
  onSave?: () => void
  onFollow?: (id: string) => void
}) {
  const [version, setVersion] = useState(id)
  const report = useResource(() => api.report(version), version)
  const versions = useResource(api.artifacts, version)
  const [text, setText] = useState<string>()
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
      const result = await api.saveReport(file.id, file.hash, text!)
      if (result.conflict) message.warning('报告已变动，双方版本均已保留，可在报告恢复中查看。', 6)
      else message.success('已保存为新版本')
      setText(undefined)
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
      {text === undefined ? (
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
            <Button onClick={() => setText(file.markdown)}>编辑报告</Button>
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
            value={text}
            rows={15}
            onChange={(e) => setText(e.target.value)}
          />
          <ErrorNote error={error} />
          <div className={s.row}>
            <Button disabled={!text.trim()} loading={busy} type="primary" onClick={save}>
              保存新版本
            </Button>
            <Button disabled={busy} onClick={() => setText(undefined)}>
              取消编辑
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
