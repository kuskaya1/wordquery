/** 与 Supabase 表结构一一对应的领域类型（数据层契约，勿随意改名）。 */

export type WordRecord = {
  id: number
  word: string
  phonetic: string | null
  meaning: string | null
  definition_en: string | null
  collins: number | null
  oxford: number | null
  tag: string | null
  bnc: string | null
  frq: string | null
  exchange: string | null
  created_at: string | null
}

export type SearchHistoryRow = {
  id: string
  user_id: string
  word: string
  queried_at: string
  updated_at: string
  deleted: boolean
  deleted_at: string | null
}

/** IndexedDB 本地草稿：云端行 + synced 同步标记。 */
export type LocalSearchRecord = {
  id: string
  word: string
  queried_at: string
  updated_at: string
  deleted: boolean
  synced: boolean
}

export type AiConversationRow = {
  id: string
  user_id: string
  question: string
  answer: string
  created_at: string
}

export type UnlockStatus = {
  click_count: number
  unlocked: boolean
}

export interface Database {
  public: {
    Tables: {
      words: {
        Row: WordRecord
        Insert: Omit<WordRecord, 'id' | 'created_at'> & {
          id?: number
          created_at?: string
        }
        Update: Partial<WordRecord>
        Relationships: []
      }
      search_history: {
        Row: SearchHistoryRow
        Insert: SearchHistoryRow
        Update: Partial<SearchHistoryRow>
        Relationships: []
      }
      ai_conversations: {
        Row: AiConversationRow
        Insert: Omit<AiConversationRow, 'id' | 'created_at'> & {
          id?: string
          created_at?: string
        }
        Update: Partial<AiConversationRow>
        Relationships: []
      }
      user_unlock: {
        Row: {
          user_id: string
          click_count: number
          unlocked: boolean
          updated_at: string
        }
        Insert: {
          user_id: string
          click_count?: number
          unlocked?: boolean
          updated_at?: string
        }
        Update: {
          user_id?: string
          click_count?: number
          unlocked?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      unlock_events: {
        Row: {
          event_id: string
          user_id: string
          created_at: string
        }
        Insert: {
          event_id: string
          user_id: string
          created_at?: string
        }
        Update: {
          event_id?: string
          user_id?: string
          created_at?: string
        }
        Relationships: []
      }
    }
    Views: Record<string, never>
    Functions: {
      register_present_click: {
        Args: { p_event_id: string }
        Returns: UnlockStatus[]
      }
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}

export type SearchState = 'idle' | 'loading' | 'success' | 'not-found' | 'error'
