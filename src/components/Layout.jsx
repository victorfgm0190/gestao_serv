import { useState } from 'react'
import { temaAtual, aplicarTema } from '../lib/theme'
import { Outlet, NavLink } from 'react-router-dom'
import useNotifications from '../hooks/useNotifications'
import { getUser, isMaster, logout } from '../lib/session'

const companies = [
  { id: 1, name: 'Lumen', color: '#3B82F6' },
  { id: 2, name: 'Imperium', color: '#8B5CF6' },
]

const navClass = ({ isActive }) =>
  `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
    isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
  }`

export default function Layout() {
  const [activeCompany, setActiveCompany] = useState(companies[0])
  const [tema, setTema] = useState(temaAtual)
  function alternarTema() {
    const novo = tema === 'dark' ? 'light' : 'dark'
    aplicarTema(novo)
    setTema(novo)
  }
  const user = getUser()
  const master = isMaster()

  useNotifications(activeCompany)

  return (
    // Viewport travada (h-screen + overflow-hidden): quem rola é o <main> e a lista de
    // menus, cada um por conta própria. Antes o <aside> não tinha rolagem e, com a lista
    // de menus maior que a tela, o rodapé (empresa + Sair) vazava para fora do container
    // e aparecia sobre o fundo branco do body.
    <div className="flex h-screen overflow-hidden bg-bg text-text">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 h-screen sticky top-0 bg-sidebar border-r border-border flex flex-col overflow-hidden">
        {/* Logo */}
        <div className="p-6 border-b border-border shrink-0">
          <h1 className="text-xl font-bold text-text">Gestão Serv</h1>
        </div>

        {/* Company Switcher */}
        <div className="p-4 border-b border-border shrink-0">
          <p className="text-xs text-subtle uppercase tracking-wider mb-2">Empresa</p>
          <div className="flex gap-2">
            {companies.map(c => (
              <button
                key={c.id}
                onClick={() => setActiveCompany(c)}
                className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium transition-all ${
                  activeCompany.id === c.id
                    ? 'text-white shadow-lg' /* fundo = cor da empresa (inline): branco nos dois temas */
                    : 'bg-surface-2 text-muted hover:bg-surface-3'
                }`}
                style={activeCompany.id === c.id ? { backgroundColor: c.color } : {}}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>

        {/* Navigation */}
        {/* min-h-0 é o que deixa o flex-1 encolher abaixo do conteúdo e rolar. */}
        <nav className="flex-1 min-h-0 overflow-y-auto scrollbar-discreta p-4 space-y-1">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>📊</span> Dashboard
          </NavLink>
          <NavLink
            to="/demands"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>📋</span> Demandas
          </NavLink>
          <NavLink
            to="/email-rules"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>⚙️</span> Regras de E-mail
          </NavLink>
          <NavLink
            to="/clientes"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>👥</span> Clientes
          </NavLink>
          <NavLink
            to="/time-entries"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>⏱️</span> Apont. de Horas
          </NavLink>
          <NavLink
            to="/financial-rules"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>💰</span> Regras Financeiras
          </NavLink>
          <NavLink
            to="/contracts"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>📄</span> Contratos
          </NavLink>
          <NavLink
            to="/financial"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>💳</span> Financeiro
          </NavLink>
          <NavLink
            to="/billing"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive ? 'bg-surface-3 text-text' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span>🧾</span> Faturamento
          </NavLink>
          <NavLink to="/faturamento/nfse-emitidas" className={navClass}>
            <span>📋</span> NFS-e emitidas
          </NavLink>
          <NavLink to="/faturamento/nfse-operacoes" className={navClass}>
            <span>🧾</span> Operações NFS-e
          </NavLink>
          <NavLink to="/fiscal" className={navClass}>
            <span>🏛️</span> Apuração Fiscal
          </NavLink>
          <NavLink to="/processos" className={navClass}>
            <span>🗂️</span> Processos
          </NavLink>
          <NavLink to="/settings" className={navClass}>
            <span>⚙️</span> Configurações
          </NavLink>
          <NavLink to="/configuracao/nfse-emitente" className={navClass}>
            <span>🏢</span> Emitente NFS-e
          </NavLink>
          <NavLink to="/configuracao/nfse" className={navClass}>
            <span>🔐</span> Certificado NFS-e
          </NavLink>
          {/* Gestão de usuários: exclusiva do administrador master. */}
          {master && (
            <NavLink to="/users" className={navClass}>
              <span>🔑</span> Usuários
            </NavLink>
          )}
        </nav>

        {/* Usuário logado + empresa ativa */}
        <div className="p-4 border-t border-border space-y-3 shrink-0 bg-sidebar">
          <div className="flex items-center gap-2">
            <div
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: activeCompany.color }}
            />
            <span className="text-xs text-muted">{activeCompany.name}</span>
          </div>
          <button
            onClick={alternarTema}
            title={tema === 'dark' ? 'Mudar para o tema claro' : 'Mudar para o tema escuro'}
            className="w-full flex items-center gap-2 px-3 py-1.5 bg-surface-2 hover:bg-surface-3 text-muted hover:text-text rounded-lg text-xs transition-colors"
          >
            <span>{tema === 'dark' ? '☀️' : '🌙'}</span>
            {tema === 'dark' ? 'Tema claro' : 'Tema escuro'}
          </button>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm text-text truncate">{user?.name || user?.username || 'Usuário'}</p>
              {master && <p className="text-xs text-amber-700 dark:text-amber-400">administrador master</p>}
            </div>
            <button
              onClick={logout}
              title="Sair"
              aria-label="Sair do sistema"
              className="shrink-0 px-3 py-1.5 bg-surface-2 hover:bg-red-100 dark:hover:bg-red-500/20 text-muted hover:text-red-700 dark:hover:text-red-400 rounded-lg text-xs transition-colors"
            >
              Sair
            </button>
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 min-w-0 min-h-0 overflow-y-auto bg-bg">
        <Outlet context={{ activeCompany, setActiveCompany, companies }} />
      </main>
    </div>
  )
}
