package main

import (
	"errors"
	"fmt"
	"os"

	"github.com/flexdinesh/zero/cmd"
)

func main() {
	if err := cmd.Execute(); err != nil {
		var exit *cmd.ExitError
		if errors.As(err, &exit) {
			if exit.Message != "" {
				_, _ = fmt.Fprintf(os.Stderr, "  %v\n", exit.Message)
			}
			os.Exit(exit.Code)
		}
		_, _ = fmt.Fprintf(os.Stderr, "  %v\n", err)
		os.Exit(1)
	}
}
