import { useEffect, useState } from 'react'
import { Button, Checkbox, Input, Modal, Select, Spin, message } from 'antd'
import { ArrowLeft, BookOpen, ListChecks, Menu, RefreshCw, Search, Trash2 } from 'lucide-react'
import type { Artifact, Job } from '@xflow/contracts'
import { api, notifyError, useResource } from './api'
import { ErrorNote } from './Common'
import { formatTime } from './reader'
import { discardDraft, Report } from './Report'
import { JobView, names, statuses } from './Research'
import { refreshJobs, show, useReader } from './store'
import s from './App.module.less'
import t from './Tasks.module.less'

type Row = {
  id: string
  title: string
  subtitle?: string
  createdAt: string
  job?: Job
  report?: Artifact
}

const active = (job: Job) => job.status === 'running' || job.status === 'queued'

export function Tasks() {
  const jobs = useReader((v) => v.jobs)
  const [reports, setReports] = useState(false)
  const files = useResource(api.artifacts, jobs.find((job) => job.artifactId)?.artifactId)
  const artifacts = files.data?.items ?? []
  return (
    <main className={t.page}>
      <header className={s.header}>
        <button className={s.mobile} aria-label="导航" onClick={() => show('menu')}>
          <Menu size={22} />
        </button>
        <h1>任务中心</h1>
        <div className={s.grow} />
        <Button
          type="text"
          aria-label="刷新任务和报告"
          icon={<RefreshCw size={16} />}
          onClick={() => {
            files.reload()
            refreshJobs().catch(notifyError)
          }}
        />
      </header>
      <div className={t.tabs}>
        <button aria-pressed={!reports} onClick={() => setReports(false)}>
          <ListChecks size={18} />
          任务记录 <b>{jobs.length}</b>
        </button>
        <button aria-pressed={reports} onClick={() => setReports(true)}>
          <BookOpen size={17} />
          研究报告 <b>{artifacts.length}</b>
        </button>
      </div>
      {reports && files.error ? (
        <ErrorNote error={files.error} />
      ) : reports && !files.data ? (
        <Spin className={s.center} />
      ) : (
        <Records
          key={String(reports)}
          reports={reports}
          jobs={jobs}
          artifacts={artifacts}
          reload={files.reload}
        />
      )}
    </main>
  )
}

function Records({
  reports,
  jobs,
  artifacts,
  reload,
}: {
  reports: boolean
  jobs: Job[]
  artifacts: Artifact[]
  reload: () => void
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [action, setAction] = useState('')
  const [focus, setFocus] = useState('')
  const [detailOpen, setDetailOpen] = useState(false)
  const [checked, setChecked] = useState<string[]>([])
  const [pending, setPending] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const rows: Row[] = reports
    ? artifacts.map((report) => ({
        report,
        id: report.id,
        createdAt: report.createdAt,
        title: report.question || report.title || report.path,
        subtitle: report.title,
      }))
    : jobs
        .filter((job) => (!status || job.status === status) && (!action || job.action === action))
        .map((job) => ({
          job,
          id: job.id,
          createdAt: job.createdAt,
          title: job.question || job.original?.title || names[job.action],
          subtitle: job.question ? job.original?.title : job.error || job.step,
        }))
  const term = query.trim().toLowerCase()
  const visible = rows.filter((row) =>
    [row.title, row.subtitle, row.report?.path].some((text) => text?.toLowerCase().includes(term)),
  )
  const current = visible.find((row) => row.id === focus) ?? visible[0]
  useEffect(() => {
    if (!focus && current) setFocus(current.id)
  }, [focus, current?.id])
  const available = visible.filter((row) => !row.job || !active(row.job))
  const selected = available.filter((row) => checked.includes(row.id))
  const reset = () => {
    setFocus('')
    setDetailOpen(false)
    setChecked([])
  }
  const remove = async () => {
    setBusy(true)
    let count = 0
    try {
      for (const row of pending) {
        if (row.report) {
          await api.removeReport(row.id, row.report.hash)
          discardDraft(row.id)
        } else await api.removeJob(row.id)
        count++
      }
      message.success(`已删除 ${count} 条${reports ? '报告版本' : '任务记录'}`)
    } catch (error) {
      message.error(`已删除 ${count} 条，清理停止。${(error as Error).message}`)
    } finally {
      const deleted = new Set(pending.slice(0, count).map((row) => row.id))
      if (deleted.has(focus)) setFocus(visible.find((row) => !deleted.has(row.id))?.id ?? '')
      setBusy(false)
      setPending([])
      setChecked([])
      reload()
      refreshJobs().catch(notifyError)
    }
  }
  return (
    <>
      <div className={t.tools}>
        <Input
          allowClear
          prefix={<Search size={16} />}
          value={query}
          placeholder={reports ? '搜索报告' : '搜索任务'}
          onChange={(e) => {
            reset()
            setQuery(e.target.value)
          }}
        />
        {!reports && (
          <>
            <Select
              aria-label="任务类型"
              value={action}
              onChange={(value) => {
                reset()
                setAction(value)
              }}
              options={Object.entries({ '': '全部类型', ...names }).map(([value, label]) => ({
                value,
                label,
              }))}
            />
            <Select
              aria-label="任务状态"
              value={status}
              onChange={(value) => {
                reset()
                setStatus(value)
              }}
              options={Object.entries({ '': '全部状态', ...statuses }).map(([value, label]) => ({
                value,
                label: label + ' ' + jobs.filter((job) => !value || job.status === value).length,
              }))}
            />
          </>
        )}
        <div className={s.grow} />
        <Button
          danger
          aria-label="删除所选"
          icon={<Trash2 size={15} />}
          disabled={!selected.length}
          onClick={() => setPending(selected)}
        >
          删除所选{selected.length ? ' (' + selected.length + ')' : ''}
        </Button>
      </div>
      {!current ? (
        <div className={s.center}>
          {reports ? <BookOpen size={32} /> : <ListChecks size={32} />}
          <h3>{term || status || action ? '没有匹配的记录' : reports ? '暂无研究报告' : '暂无任务'}</h3>
          <small>
            {term || status || action
              ? '试试其他关键词或筛选条件'
              : '从消息中发起研究，完成后可在这里查看结果。'}
          </small>
        </div>
      ) : (
        <div className={t.panes}>
          <div className={t.index}>
            <div className={t.summary}>
              <Checkbox
                disabled={!available.length}
                checked={!!selected.length && selected.length === available.length}
                indeterminate={!!selected.length && selected.length < available.length}
                onChange={(e) => setChecked(e.target.checked ? available.map((row) => row.id) : [])}
              >
                全选可删除项
              </Checkbox>
              <small>共 {visible.length} 条</small>
            </div>
            <div className={t.scroll}>
              {visible.map(({ id, job, report, title, subtitle, createdAt }) => (
                <div key={id} className={id === current.id ? t.chosen : t.entry}>
                  <Checkbox
                    aria-label={'选择 ' + title + (report ? ' v' + report.version : '')}
                    checked={checked.includes(id)}
                    disabled={job && active(job)}
                    onChange={(e) =>
                      setChecked(e.target.checked ? [...checked, id] : checked.filter((v) => v !== id))
                    }
                  />
                  <button
                    onClick={() => {
                      setFocus(id)
                      setDetailOpen(true)
                    }}
                    aria-current={id === current.id}
                  >
                    <span className={t.meta}>
                      {job ? names[job.action] : '报告 v' + report?.version}
                      {job && <span data-status={job.status}>{statuses[job.status]}</span>}
                      {report?.missing && <span>文件缺失</span>}
                      <time>{formatTime(createdAt)}</time>
                    </span>
                    <strong>{title}</strong>
                    {subtitle && subtitle !== title && <small>{subtitle}</small>}
                  </button>
                </div>
              ))}
            </div>
          </div>
          <section key={current.id} className={t.detail} data-open={detailOpen}>
            <button className={t.back} onClick={() => setDetailOpen(false)}>
              <ArrowLeft size={16} /> 返回列表
            </button>
            <h2>{current.title}</h2>
            {current.job ? (
              <JobView job={current.job} inTaskCenter onSave={reload} />
            ) : (
              <Report id={current.id} onSave={reload} onVersion={setFocus} />
            )}
          </section>
        </div>
      )}
      <Modal
        open={!!pending.length}
        title={reports ? '删除选中的报告版本？' : '删除选中的任务记录？'}
        okText="确认删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        onCancel={() => !busy && setPending([])}
        onOk={remove}
      >
        {reports
          ? `将永久删除 ${pending.length} 个报告版本、对应的本地 Markdown 文件和未保存的草稿。任务记录和其他版本会保留。`
          : `将永久删除 ${pending.length} 条任务记录及其结果。研究报告和原消息会保留，已用额度不会退回。`}
      </Modal>
    </>
  )
}
