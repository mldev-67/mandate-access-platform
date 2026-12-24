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
import { NIKA_UPD_SOURCES } from '../data/mock'
import { radii, spacing, typography } from '../theme/tokens'
import {
  collectDedupSources,
  stripTechIds,
  type ChatMessage,
} from '../types/models'
import { AppButton, Badge } from '../components/ui'

const STARTER_GREETING =
  'Привет, я Н.И.К.А - твой Нейросетевой Интеллектуальный Корпоративный Ассистент'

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

function buildDemoReply(query: string): { text: string; sources?: ChatMessage['sources'] } {
  const q = query.toLowerCase()
  if (q.includes('упд') || q.includes('счёт') || q.includes('счет') || q.includes('подписывать')) {
    return {
      text: stripTechIds(
        'Чтобы подписывать УПД от имени компании:\n\n' +
          '1. Проверьте, что у вас есть действующая личная УКЭП.\n' +
          '2. В разделе «МЧД и заявки» создайте новую заявку на полномочия «Подписание УПД и актов выполненных работ».\n' +
          '3. Дождитесь согласования руководителя отдела (с комментарием), правовой проверки юристом (карточка holderInfo без ИНН/СНИЛС) и подписи директора.\n' +
          '4. После получения квитанции ФНС доверенность автоматически появится в архиве.',
      ),
      sources: NIKA_UPD_SOURCES,
    }
  }
  if (q.includes('перевыпуск') || q.includes('перевыпустить')) {
    return {
      text: 'Перевыпуск действующей МЧД запрещён регламентом холдинга. Если изменились полномочия или срок, оформите новую заявку в разделе «МЧД и заявки».',
    }
  }
  if (q.includes('печат')) {
    return {
      text: 'Учёт физических печатей проходит 4 этапа: «В юротделе» → «Выдана» → «Принята кадрами — ждёт юриста» → «В юротделе» (или «Расхождение» при несовпадении оттиска).',
    }
  }
  if (q.includes('маршрут') || q.includes('мчд')) {
    return {
      text: 'Актуальный маршрут МЧД: Сотрудник → Руководитель отдела → Юрист → Директор → ФНС → Архив. Единый отдел ИБ в маршруте МЧД не участвует.',
    }
  }
  return {
    text: stripTechIds(
      `Я приняла ваш вопрос: «${query}». Для точной инструкции по полномочиям попробуйте сценарий по УПД или откройте раздел «МЧД и заявки».`,
    ),
    sources: NIKA_UPD_SOURCES.slice(0, 1),
  }
}

export function AssistantScreen() {
  const { palette, appMode, apiClient, selectedOrg, availableOrgs, showToast } = useApp()
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'starter',
      role: 'assistant',
      mode: 'greeting',
      text: STARTER_GREETING,
      engine: 'Н.И.К.А',
      time: nowTime(),
    },
  ])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const scrollRef = useRef<ScrollView>(null)
  const seqRef = useRef(1)

  useEffect(() => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80)
  }, [messages.length, busy])

  const sendMessage = async (raw: string) => {
    const query = raw.trim()
    if (query.length < 2 || busy) return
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
      const targetOrgId =
        selectedOrg === 'all' ? (availableOrgs[0]?.id ?? 'ao-sm') : selectedOrg
      if (appMode === 'live') {
        const res = await apiClient.askAssistant(targetOrgId, query)
        setMessages((prev) => [
          ...prev,
          {
            id: `m-${seqRef.current++}`,
            role: 'assistant',
            mode: 'qa',
            text: stripTechIds(res.answer),
            engine: stripTechIds(res.engine) || 'Н.И.К.А',
            sources: res.sources,
            time: nowTime(),
          },
        ])
      } else {
        await new Promise((resolve) => setTimeout(resolve, 260))
        const demo = buildDemoReply(query)
        setMessages((prev) => [
          ...prev,
          {
            id: `m-${seqRef.current++}`,
            role: 'assistant',
            mode: 'qa',
            text: demo.text,
            engine: 'Н.И.К.А',
            sources: demo.sources,
            time: nowTime(),
          },
        ])
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `m-${seqRef.current++}`,
          role: 'assistant',
          mode: 'error',
          text:
            err instanceof Error
              ? stripTechIds(err.message)
              : 'Не удалось получить ответ от ассистента.',
          engine: 'Н.И.К.А',
          time: nowTime(),
        },
      ])
    } finally {
      setBusy(false)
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
        <Badge
          label={appMode === 'live' ? 'Live RAG' : 'Демо'}
          tone={appMode === 'live' ? 'ok' : 'info'}
        />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipsScroll}
        contentContainerStyle={styles.chipsRow}
      >
        {QUICK_PROMPTS.map((prompt) => (
          <Pressable
            key={prompt}
            onPress={() => void sendMessage(prompt)}
            style={[
              styles.chip,
              { backgroundColor: palette.surface, borderColor: palette.stroke },
            ]}
          >
            <Text style={[styles.chipText, { color: palette.link }]}>{prompt}</Text>
          </Pressable>
        ))}
      </ScrollView>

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
                    {msg.engine ?? 'Н.И.К.А'}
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
          maxLength={600}
        />
        <AppButton
          label="Отправить"
          icon="send-outline"
          variant="primary"
          disabled={busy || input.trim().length < 2}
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
