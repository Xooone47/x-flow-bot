import { createRoot } from 'react-dom/client'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { App } from './App'

createRoot(document.getElementById('root')!).render(
  <ConfigProvider
    locale={zhCN}
    button={{ autoInsertSpace: false }}
    theme={{
      token: {
        colorPrimary: '#2758d8',
        colorText: '#182338',
        colorTextSecondary: '#657185',
        colorBorder: '#dce2eb',
        fontFamily: '"Avenir Next","PingFang SC","Microsoft Yahei",sans-serif',
        borderRadius: 8,
        controlHeight: 36,
      },
      components: { Button: { primaryShadow: '0 1px 2px #15305e24' } },
    }}
  >
    <App />
  </ConfigProvider>,
)
