/** Contract for cross-department communication inside the monolith (not implemented). */
export interface DomainEvent<TName extends string = string, TPayload = unknown> {
  name: TName;
  occurredAt: Date;
  payload: TPayload;
}

export interface EventBus {
  publish(event: DomainEvent): Promise<void>;
  subscribe(name: string, handler: (event: DomainEvent) => Promise<void>): void;
}
