import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Highlight } from "../../components/highlight.tsx";

describe("Highlight", () => {
  it("marks every searched word, case-insensitively", () => {
    const { container } = render(<Highlight text="Sync engine resyncs" words={["sync"]} />);
    const marks = [...container.querySelectorAll("mark")].map((m) => m.textContent);
    expect(marks).toEqual(["Sync", "sync"]);
    expect(container.textContent).toBe("Sync engine resyncs");
  });

  it("treats regex characters as plain text", () => {
    render(<Highlight text="Fix a+b (urgent)" words={["a+b", "(urgent"]} />);
    expect(screen.getByText("a+b").tagName).toBe("MARK");
    expect(screen.getByText("(urgent").tagName).toBe("MARK");
  });

  it("renders the text unchanged with no words", () => {
    const { container } = render(<Highlight text="Plain title" words={[" "]} />);
    expect(container.querySelector("mark")).toBeNull();
    expect(container.textContent).toBe("Plain title");
  });
});
