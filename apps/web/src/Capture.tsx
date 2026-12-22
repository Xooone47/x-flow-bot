import { useState } from 'react'
import { Button, Input, Modal, message } from 'antd'
import { Link2 } from 'lucide-react'
import type { Entry } from '@xflow/contracts'
import { api, useAction } from './api'
import { isOriginalPreview, splitTerms } from './reader'
import { Field, ErrorNote } from './Common'
import { load, show, useReader } from './store'
import s from './App.module.less'

export function Capture() {
  const open = useReader((v) => v.panel === 'add')
  const [url, setURL] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [tags, setTags] = useState('')
  const [preview, setPreview] = useState<Entry>()
  const { busy, error, run } = useAction()
  const original =
    preview && isOriginalPreview({ url, body }, { url: preview.url ?? '', body: preview.content ?? '' })
  const save = () =>
    run(async () => {
      await api.capture({
        ...(original ? preview : {}),
        url: url.trim() || undefined,
        title: title.trim() || url.trim() || body.trim().slice(0, 60),
        content: body.trim(),
        tags: splitTerms(tags),
        kind: original ? preview.kind : 'excerpt',
      })
      setURL('')
      setTitle('')
      setBody('')
      setTags('')
      setPreview(undefined)
      show()
      message.success('消息已保存')
      await load({})
    })
  const read = () =>
    run(async () => {
      const entry = await api.preview(url.trim())
      setPreview(entry)
      setURL(entry.url || url.trim())
      setTitle(entry.title)
      setBody(entry.content || '')
      setTags(entry.tags?.join('，') ?? '')
    })
  return (
    <Modal
      title="添加链接或摘录"
      open={open}
      onCancel={() => show()}
      onOk={save}
      confirmLoading={busy}
      okText="保存消息"
      okButtonProps={{ disabled: !url.trim() && !body.trim() && !title.trim() }}
    >
      <div className={s.stack}>
        <small>可直接填写内容。预览会访问链接，保存后只收录这一条消息。</small>
        <div className={s.row}>
          <Input
            aria-label="链接"
            prefix={<Link2 size={16} />}
            placeholder="https://"
            disabled={busy}
            value={url}
            onChange={(e) => setURL(e.target.value)}
          />
          <Button disabled={!url.trim() || busy} onClick={read}>
            预览
          </Button>
        </div>
        <ErrorNote error={error} />
        <Field label="标题">
          <Input
            value={title}
            disabled={busy}
            aria-label="标题"
            onChange={(e) => setTitle(e.target.value)}
            placeholder="给这条消息起个标题"
          />
        </Field>
        <Field label={original ? (preview.kind === 'full' ? '正文' : '摘要') : '用户摘录'}>
          <Input.TextArea
            rows={6}
            value={body}
            disabled={busy}
            aria-label="摘录"
            onChange={(e) => setBody(e.target.value)}
            placeholder="粘贴原文或记录你的想法"
          />
        </Field>
        <Field label="标签">
          <Input
            value={tags}
            disabled={busy}
            aria-label="标签"
            onChange={(e) => setTags(e.target.value)}
            placeholder="用逗号分隔"
          />
        </Field>
      </div>
    </Modal>
  )
}
