export enum MessageType {
    PRIVATE = 'private',
    GROUP = 'group'
}

export interface Message {
    message_id: number,
    from: {
        id: number,
        first_name: string;
        username: string,
    },
    chat: {
        id: number, // chat id
        title: string, //group name
        username: string,
        type: MessageType,
    },
    message_thread_id?: number,
    reply_to_message?: {
        message_id: number,
        from?: { id: number; first_name?: string; username?: string },
        text?: string,
        caption?: string,
        forum_topic_created?: object,
    },
    text: string,
    caption?: string,
    caption_entities?: { type: string }[],
    photo: {
        file_id: string,
        file_unique_id: string,
        file_size: number,
        width: number,
        height: number,
    }[],
    entities?: any[],
}
