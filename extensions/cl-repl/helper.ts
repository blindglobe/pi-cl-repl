/**
 * cl-repl — generated Lisp helper script.
 *
 * The persistent session runs a generated helper that bootstraps
 * Quicklisp (best effort, first probe wins), then speaks a line-based
 * protocol on stdin/stdout:
 *
 *   <sentinel>
 *   REQ
 *   <type>            — "eval" | "load" | "status" | "quit"
 *   <nlines>          — number of payload lines
 *   <payload lines…>
 *
 * The helper reads the sentinel line first, then the REQ line, then
 * dispatches on the type. It prints output, then echoes the sentinel
 * back as the end-of-response marker. The sentinel is unique per
 * request (the extension generates it), so eval output can never
 * collide with it.
 *
 * The helper is generated, not checked in, so the Quicklisp probe
 * list can be embedded without a separate config file. It is portable:
 * no uiop, no implementation-specific readers, no #\ literals.
 */

export function generateHelperScript(setups: string[]): string {
	const quoted = setups.map((s) => `"${s.replace(/(["\\])/g, "\\$1")}"`).join(" ");
	return `;;;; cl-repl: generated helper — safe to delete.
(in-package :common-lisp-user)

(handler-case
    (let ((setups (list ${quoted})))
      (dolist (setup setups)
        (when (probe-file setup)
          (load setup)
          (return))))
  (error (c)
    (format t "~&CL-REPL: quicklisp bootstrap failed: ~A~%" c)))

(defun read-line-or-eof ()
  (let ((line (read-line *standard-input* nil nil)))
    (if (null line) :eof line)))

(defun eval-block (code)
  (let ((*standard-input* (make-string-input-stream code)))
    (loop
      (let ((form (read *standard-input* nil :eof)))
        (when (eq form :eof) (return))
        (handler-case
            (let ((result (eval form)))
              (unless (null result)
                (format t "~&=> ~A~%" result)))
          (error (c)
            (format t "~&=> ERROR: ~A~%" c)))))))

(defun load-system (name force)
  (handler-case
      (progn
        (cond
          ((find-package :quicklisp)
           (if force
               (ql:quickload (intern name :keyword) :force t)
               (ql:quickload (intern name :keyword))))
          (t
           (asdf:load-system (intern name :keyword) :force force)))
        (format t "~&CL-REPL: loaded ~A~%" name))
    (error (c)
      (format t "~&CL-REPL: error loading ~A: ~A~%" name c))))

(defun status ()
  (format t "~&CL-REPL: implementation ~A~%" (lisp-implementation-type))
  (format t "CL-REPL: version ~A~%" (lisp-implementation-version))
  (format t "CL-REPL: package ~A~%" (package-name *package*))
  (format t "CL-REPL: quicklisp ~A~%" (if (find-package :quicklisp) "loaded" "not loaded")))

(loop
  (let ((sentinel (read-line-or-eof)))
    (when (eq sentinel :eof) (return))
    (handler-case
        (progn
          (let ((line (read-line-or-eof)))
            (if (not (string= line "REQ"))
                (format t "~&CL-REPL: ignoring line: ~A~%" line)
                (let* ((type (read-line-or-eof))
                       (nlines-str (read-line-or-eof))
                       (nlines (and (not (eq nlines-str :eof))
                                   (parse-integer nlines-str :junk-allowed nil))))
                  (cond
                    ((or (eq type :eof) (not nlines))
                     (format t "~&CL-REPL: bad request~%"))
                    (t
                     (let ((lines (loop repeat nlines collect (read-line-or-eof))))
                       (cond
                         ((string= type "eval")
                          (eval-block (format nil "~{~A~^~%~}" lines)))
                         ((string= type "load")
                          (load-system (nth 0 lines)
                                       (and (>= (length lines) 2)
                                            (string= (nth 1 lines) "t"))))
                         ((string= type "status")
                          (status))
                         ((string= type "quit")
                          (format t "~&CL-REPL: quitting~%"))
                         (t
                          (format t "~&CL-REPL: unknown command: ~A~%" type)))))))))
          (format t "~&~A~%" sentinel))
      (error (c)
        (format t "~&CL-REPL: error: ~A~%" c)
        (format t "~&~A~%" sentinel)))))
`;
}
