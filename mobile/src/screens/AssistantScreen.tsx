import React, { useEffect, useRef, useState } from 'react'
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useApp } from '../context/AppContext'
import type { AssistantQueryResponse } from '../api/client'
import { radii, spacing, typography } from '../theme/tokens'
import {
  collectDedupSources,
  stripTechIds,
  type ChatMessage,
} from '../types/models'
import { AppButton, Badge } from '../components/ui'

const STARTER_GREETING =
  'Привет! Я Н.И.К.А — ваш персональный ИИ-помощник. Чем могу помочь?'

const UPD_PROMPT = 'Хочу подписывать УПД. Что мне делать?'

const QUICK_PROMPTS = [
  UPD_PROMPT,
  'Какой маршрут согласования МЧД?',
  'Как вернуть физическую печать?',
  'Можно ли перевыпустить действующую МЧД?',
]

function nowTime(): string {
  return new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

function initialMessages(): ChatMessage[] {
  return [{ id: 'starter', role: 'assistant', mode: 'greeting', text: STARTER_GREETING, time: nowTime() }]
}

export function AssistantScreen() {
  const { session, appMode, selectedOrg, availableOrgs } = useApp()
  const orgId = selectedOrg === 'all' ? availableOrgs[0]?.id : selectedOrg
  return (
    <Dialogue
      key={JSON.stringify([session?.login, appMode, selectedOrg, orgId])}
      orgId={orgId}
    />
  )
}

function Dialogue({ orgId }: { orgId?: string }) {
  const { palette, appMode, apiClient, showToast } = useApp()
  const live = appMode === 'live' && !!orgId
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages)
  const topicRef = useRef<AssistantQueryResponse['context_topic']>(null)
  const pendingRef = useRef<symbol | null>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const scrollRef = useRef<ScrollView>(null)
  const seqRef = useRef(1)

  useEffect(() => {
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80)
    return () => clearTimeout(timer)
  }, [messages.length, busy])

  useEffect(() => () => { pendingRef.current = null }, [])

  function reset() {
    pendingRef.current = null
    topicRef.current = null
    setBusy(false)
    setInput('')
    setMessages(initialMessages())
  }

  const sendMessage = async (raw: string) => {
    const query = raw.trim()
    if (!live || !orgId || !query || pendingRef.current) return
    const request = Symbol()
    pendingRef.current = request
    const previous = topicRef.current
    topicRef.current = null
    setInput('')

    const userMsg: ChatMessage = {
      id: `m-${seqRef.current++}`,
      role: 'user',
      mode: 'qa',
      text: query,
      time: nowTime(),
    }
    setMessages((prev) => [...prev, userMsg])
    setBusy(true)

    try {
      const res = await apiClient.askAssistant(orgId, query, previous)
      if (pendingRef.current !== request) return
      const answer = stripTechIds(res.answer)
      if (!answer) throw Error('Н.И.К.А вернула пустой ответ. Повторите запрос.')
      const reference = res.query_type === 'knowledge' && res.status === 'ok'
      const mixed = res.query_type === 'combined' && res.status === 'partial'
      topicRef.current = reference ? res.context_topic ?? null : null
      const reply: ChatMessage = {
        id: 'm-' + seqRef.current++, role: 'assistant', mode: 'qa', text: answer,
        sources: reference || mixed ? res.sources : undefined, time: nowTime(),
      }
      setMessages((prev) => [...prev, reply])
    } catch (err) {
      if (pendingRef.current !== request) return
      const failure: ChatMessage = {
        id: 'm-' + seqRef.current++, role: 'assistant', mode: 'error',
        text: err instanceof Error ? stripTechIds(err.message) : 'Не удалось получить ответ от Н.И.К.А.',
        time: nowTime(),
      }
      setMessages((prev) => [...prev, failure])
    } finally {
      if (pendingRef.current === request) {
        pendingRef.current = null
        setBusy(false)
      }
    }
  }

  const openSourceUrl = (url: string) => {
    Linking.openURL(url).catch(() => {
      showToast(`Ссылка: ${url}`, 'info')
    })
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={84}
    >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.h1, { color: palette.text }]}>Н.И.К.А</Text>
          <Text style={[styles.sub, { color: palette.subtle }]}>
            Корпоративный ассистент по МЧД, УПД и регламентам
          </Text>
        </View>
        {live ? (
          <AppButton label="Новый диалог" variant="ghost" onPress={reset} />
        ) : (
          <Badge label={appMode === 'demo' ? 'Демо' : 'Нет организации'} tone="info" />
        )}
      </View>

      {!live && (
        <Text style={{ color: palette.subtle, padding: spacing.lg }}>
          {appMode === 'demo'
            ? 'В деморежиме чат отключён. Для общения с Н.И.К.А войдите в режиме «Реальный API».'
            : 'Выберите организацию для работы с Н.И.К.А.'}
        </Text>
      )}
      {live && <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipsScroll}
        contentContainerStyle={styles.chipsRow}
      >
        {QUICK_PROMPTS.map((prompt) => (
          <Pressable
            key={prompt}
            disabled={busy}
            onPress={() => void sendMessage(prompt)}
            accessibilityRole="button"
            accessibilityLabel={`Быстрый вопрос: ${prompt}`}
            accessibilityState={{ disabled: busy }}
            style={[
              styles.chip,
              { backgroundColor: palette.surface, borderColor: palette.stroke },
            ]}
          >
            <Text style={[styles.chipText, { color: palette.link }]}>{prompt}</Text>
          </Pressable>
        ))}
      </ScrollView>}

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.messages}
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user'
          const dedupSources = collectDedupSources(msg.sources)

          return (
            <View
              key={msg.id}
              style={[
                styles.bubble,
                isUser
                  ? {
                      alignSelf: 'flex-end',
                      backgroundColor: palette.blue,
                      borderColor: palette.blue,
                    }
                  : {
                      alignSelf: 'flex-start',
                      backgroundColor: palette.glass,
                      borderColor: msg.mode === 'error' ? palette.redLine : palette.line,
                    },
              ]}
            >
              {!isUser && (
                <View style={styles.bubbleMeta}>
                  <Text style={[styles.engine, { color: palette.link }]}>
                    Н.И.К.А
                  </Text>
                  <Text style={[styles.time, { color: palette.quiet }]}>{msg.time}</Text>
                </View>
              )}

              <Text
                style={[
                  styles.msgText,
                  { color: isUser ? palette.white : palette.text },
                ]}
              >
                {msg.text}
              </Text>

              {isUser && (
                <Text style={[styles.time, { color: 'rgba(255,255,255,0.78)', alignSelf: 'flex-end' }]}>
                  {msg.time}
                </Text>
              )}

              {dedupSources.length > 0 && (
                <View style={[styles.sourcesWrap, { borderTopColor: palette.line }]}>
                  <Text style={[styles.sourcesTitle, { color: palette.quiet }]}>
                    Источники:
                  </Text>
                  {dedupSources.map((src) => (
                    <Pressable
                      key={src.key}
                      disabled={!src.url}
                      onPress={() => src.url && openSourceUrl(src.url)}
                      accessibilityRole={src.url ? 'link' : 'text'}
                      accessibilityLabel={`Источник: ${src.title}`}
                      accessibilityState={{ disabled: !src.url }}
                      style={[
                        styles.sourceRow,
                        {
                          backgroundColor: palette.surface,
                          borderColor: palette.line,
                        },
                      ]}
                    >
                      <Ionicons
                        name={src.url ? 'open-outline' : 'document-text-outline'}
                        size={14}
                        color={palette.link}
                      />
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.sourceTitle,
                            { color: src.url ? palette.link : palette.text },
                          ]}
                        >
                          {src.title}
                        </Text>
                        {src.section && (
                          <Text style={[styles.sourceSection, { color: palette.quiet }]}>
                            {src.section}
                          </Text>
                        )}
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          )
        })}

        {busy && (
          <View
            style={[
              styles.bubble,
              {
                alignSelf: 'flex-start',
                backgroundColor: palette.glass,
                borderColor: palette.line,
              },
            ]}
          >
            <Text style={[styles.msgText, { color: palette.subtle }]}>
              Н.И.К.А готовит ответ…
            </Text>
          </View>
        )}
      </ScrollView>

      <View
        style={[
          styles.composer,
          { backgroundColor: palette.rail, borderTopColor: palette.line },
        ]}
      >
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder="Спросите Н.И.К.А о МЧД, УПД или печатях…"
          placeholderTextColor={palette.quiet}
          style={[
            styles.input,
            {
              backgroundColor: palette.surface,
              borderColor: palette.stroke,
              color: palette.text,
            },
          ]}
          multiline
          editable={live && !busy}
          maxLength={2000}
        />
        <AppButton
          label="Отправить"
          icon="send-outline"
          variant="primary"
          disabled={!live || busy || !input.trim()}
          onPress={() => void sendMessage(input)}
        />
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  h1: {
    ...typography.h2,
  },
  sub: {
    fontSize: 12,
    marginTop: 1,
  },
  chipsScroll: {
    flexGrow: 0,
    maxHeight: 44,
  },
  chipsRow: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
    gap: 8,
    alignItems: 'center',
  },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  messages: {
    padding: spacing.lg,
    gap: 10,
    paddingBottom: 18,
  },
  bubble: {
    maxWidth: '90%',
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  bubbleMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  engine: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  time: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  msgText: {
    fontSize: 14,
    lineHeight: 20,
  },
  sourcesWrap: {
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    gap: 6,
  },
  sourcesTitle: {
    fontSize: 11,
    fontWeight: '700',
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: radii.sm,
    borderWidth: 1,
  },
  sourceTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  sourceSection: {
    fontSize: 11,
    marginTop: 1,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 110,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
})
